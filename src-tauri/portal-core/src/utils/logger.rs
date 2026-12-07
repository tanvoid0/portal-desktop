//! The app's one log. Every line lands in an in-memory ring the Logs page tails
//! (`get_app_logs`) and in a rotating JSONL file under `<data dir>/logs/` that
//! outlives the process, so a crash or a hang can still be read afterwards.
//!
//! What feeds it: the `log_*!` macros, every `println!` / `eprintln!` in both
//! crates (shadowed at the crate roots, see [`print_line`]), panics, and the
//! webview's own errors (`write_app_logs`). All of it is redacted before it is
//! kept.
//!
//! The crew plugin's `logs` MCP tool reads the files directly: the JSON shape of
//! [`LogRecord`] and the file names are its contract too.

use chrono::{SecondsFormat, Utc};
use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fmt;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, MutexGuard, OnceLock, PoisonError, TryLockError};

/// Lines the ring holds. Older ones are still in the file.
const RING_CAPACITY: usize = 5000;
/// Size at which `portal.jsonl` rolls over.
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
/// Rolled files kept beside it: `portal.1.jsonl` (newest) ..= `portal.3.jsonl`.
const ROLLED_FILES: u32 = 3;
const MAX_MESSAGE_BYTES: usize = 8 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

impl fmt::Display for LogLevel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            LogLevel::Debug => "DEBUG",
            LogLevel::Info => "INFO",
            LogLevel::Warn => "WARN",
            LogLevel::Error => "ERROR",
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LogSource {
    Backend,
    Frontend,
}

#[derive(Debug, Clone, Serialize)]
pub struct LogRecord {
    /// Monotonic within one run of the app; the cursor a tailer passes back.
    pub seq: u64,
    /// RFC 3339, UTC, millisecond precision.
    pub ts: String,
    pub level: LogLevel,
    pub source: LogSource,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    pub message: String,
}

/// What a tailer gets back for the cursor it passed in.
#[derive(Debug, Serialize)]
pub struct LogSnapshot {
    pub entries: Vec<LogRecord>,
    pub next: u64,
    /// Lines the ring let go before this tailer saw them.
    pub dropped: u64,
    /// The file the lines are also written to, once startup has opened it.
    pub file: Option<String>,
}

struct LogFile {
    path: PathBuf,
    handle: Option<File>,
    size: u64,
    max_bytes: u64,
}

fn open_append(path: &Path) -> std::io::Result<File> {
    OpenOptions::new().create(true).append(true).open(path)
}

fn rolled(path: &Path, n: u32) -> PathBuf {
    path.with_extension(format!("{n}.jsonl"))
}

impl LogFile {
    fn open(path: PathBuf, max_bytes: u64) -> std::io::Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let handle = open_append(&path)?;
        let size = handle.metadata().map(|m| m.len()).unwrap_or(0);
        Ok(Self {
            path,
            handle: Some(handle),
            size,
            max_bytes,
        })
    }

    fn write(&mut self, record: &LogRecord) {
        let Ok(mut line) = serde_json::to_vec(record) else {
            return;
        };
        line.push(b'\n');
        if self.size > 0 && self.size + line.len() as u64 > self.max_bytes {
            self.roll();
        }
        // One `write_all` per line, unbuffered: nothing is lost if the process dies.
        if let Some(handle) = &mut self.handle {
            if handle.write_all(&line).is_ok() {
                self.size += line.len() as u64;
            }
        }
    }

    fn roll(&mut self) {
        // Windows will not rename a file this process holds open.
        self.handle = None;
        for n in (1..ROLLED_FILES).rev() {
            let _ = std::fs::rename(rolled(&self.path, n), rolled(&self.path, n + 1));
        }
        let _ = std::fs::rename(&self.path, rolled(&self.path, 1));
        self.handle = open_append(&self.path).ok();
        // Zero even if the rename failed, so a held file is retried a whole
        // file's worth later rather than on every line.
        self.size = 0;
    }
}

struct Store {
    ring: VecDeque<LogRecord>,
    capacity: usize,
    next_seq: u64,
    file: Option<LogFile>,
}

impl Store {
    const fn new(capacity: usize) -> Self {
        Self {
            ring: VecDeque::new(),
            capacity,
            next_seq: 0,
            file: None,
        }
    }

    fn push(&mut self, level: LogLevel, source: LogSource, context: Option<&str>, message: &str) {
        let record = LogRecord {
            seq: self.next_seq,
            ts: Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
            level,
            source,
            context: context.map(str::to_string),
            message: clean(message),
        };
        self.next_seq += 1;
        if let Some(file) = &mut self.file {
            file.write(&record);
        }
        if self.ring.len() == self.capacity {
            self.ring.pop_front();
        }
        self.ring.push_back(record);
    }

    /// Start mirroring to `file`, beginning with what was logged before it opened.
    fn attach(&mut self, mut file: LogFile) {
        for record in &self.ring {
            file.write(record);
        }
        self.file = Some(file);
    }

    fn snapshot(&self, after: u64) -> LogSnapshot {
        // A cursor from a previous run of the app starts over rather than
        // waiting for this run to catch up with it.
        let after = if after > self.next_seq { 0 } else { after };
        let oldest = self.ring.front().map_or(after, |r| r.seq);
        LogSnapshot {
            entries: self
                .ring
                .iter()
                .filter(|r| r.seq >= after)
                .cloned()
                .collect(),
            next: self.next_seq,
            dropped: oldest.saturating_sub(after),
            file: self.file.as_ref().map(|f| f.path.display().to_string()),
        }
    }
}

static STORE: Mutex<Store> = Mutex::new(Store::new(RING_CAPACITY));
/// The file's path, readable without the lock (for [`record_panic`]).
static FILE_PATH: OnceLock<PathBuf> = OnceLock::new();

/// Poison is ignored: a panic elsewhere must not stop the log that records it.
fn store() -> MutexGuard<'static, Store> {
    STORE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Mirror the log to `<data_dir>/logs/portal.jsonl` from here on.
pub fn attach_file(data_dir: &Path) -> std::io::Result<PathBuf> {
    let path = data_dir.join("logs").join("portal.jsonl");
    let file = LogFile::open(path.clone(), MAX_FILE_BYTES)?;
    store().attach(file);
    let _ = FILE_PATH.set(path.clone());
    Ok(path)
}

pub fn snapshot(after: u64) -> LogSnapshot {
    store().snapshot(after)
}

/// Keep one line without echoing it to the console. Debug lines are kept by
/// debug builds only.
pub fn record(level: LogLevel, source: LogSource, context: Option<&str>, message: &str) {
    if level == LogLevel::Debug && !cfg!(debug_assertions) {
        return;
    }
    store().push(level, source, context, message);
}

/// What the `log_*!` macros call: the console, then the log.
pub fn log(level: LogLevel, context: Option<&str>, message: &str) {
    if level == LogLevel::Debug && !cfg!(debug_assertions) {
        return;
    }
    let time = Utc::now().format("%Y-%m-%d %H:%M:%S%.3f");
    let tag = context.map(|c| format!("[{c}]")).unwrap_or_default();
    let line = format!("[{time}] [{level}] {tag}{message}");
    echo(level >= LogLevel::Warn, &line);
    record(level, LogSource::Backend, context, message);
}

/// Not `println!`: that panics when the pipe it writes to has lost its reader.
fn echo(to_stderr: bool, line: &str) {
    let _ = if to_stderr {
        writeln!(std::io::stderr(), "{line}")
    } else {
        writeln!(std::io::stdout(), "{line}")
    };
}

/// Behind the `println!` / `eprintln!` shadows at both crate roots: the console
/// gets exactly the text it always did, and the log gets a copy. A leading
/// `[tag]` becomes the context; otherwise the calling domain does.
pub fn print_line(module: &str, to_stderr: bool, args: fmt::Arguments<'_>) {
    let text = args.to_string();
    echo(to_stderr, &text);
    if text.trim().is_empty() {
        return;
    }
    let (context, message) = split_tag(&text).unwrap_or((module_context(module), &text));
    let level = if to_stderr {
        LogLevel::Warn
    } else {
        LogLevel::Info
    };
    record(level, LogSource::Backend, Some(context), message);
}

fn split_tag(text: &str) -> Option<(&str, &str)> {
    let (tag, rest) = text.strip_prefix('[')?.split_once(']')?;
    let plain = !tag.is_empty()
        && tag.len() <= 40
        && tag
            .chars()
            .all(|c| c.is_ascii_alphabetic() || matches!(c, '-' | '_' | ' ' | ':'));
    plain.then(|| (tag, rest.trim_start()))
}

/// `a::domains::coder::service` → `coder`; anything else → its last segment.
fn module_context(module: &str) -> &str {
    let mut parts = module.split("::");
    if parts.any(|p| p == "domains") {
        if let Some(domain) = parts.next() {
            return domain;
        }
    }
    module.rsplit("::").next().unwrap_or(module)
}

/// For the panic hook, which must never block: the panic may have fired on a
/// thread that holds the log's own lock.
pub fn record_panic(message: &str) {
    let push = |mut store: MutexGuard<'_, Store>| {
        store.push(LogLevel::Error, LogSource::Backend, Some("panic"), message)
    };
    match STORE.try_lock() {
        Ok(store) => push(store),
        Err(TryLockError::Poisoned(poisoned)) => push(poisoned.into_inner()),
        Err(TryLockError::WouldBlock) => {
            let Some(path) = FILE_PATH.get() else { return };
            let record = serde_json::json!({
                "ts": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
                "level": LogLevel::Error,
                "source": LogSource::Backend,
                "context": "panic",
                "message": clean(message),
            });
            if let Ok(mut file) = open_append(path) {
                let _ = file.write_all(format!("{record}\n").as_bytes());
            }
        }
    }
}

/// Redact, then cap. This log is on disk and read by agents over MCP, so a
/// credential must not survive into it.
fn clean(message: &str) -> String {
    let mut out = redact_credentials(message);
    if out.len() > MAX_MESSAGE_BYTES {
        let mut cut = MAX_MESSAGE_BYTES;
        while !out.is_char_boundary(cut) {
            cut -= 1;
        }
        let rest = out.len() - cut;
        out.truncate(cut);
        out.push_str(&format!("… [{rest} bytes cut]"));
    }
    out
}

/// For the rules below: what may sit between a tool and its flag, which is words and quoted
/// strings up to the end of that command. `;`, `|`, `&&` and a new line end it; a `;` in quotes
/// and the `&` of a URL's query do not.
macro_rules! args {
    () => {
        r#"(?:(?:[^|;&\n"']|"(?:\\.|[^"\n])*"|'[^'\n]*'|&[^&|;\s])*?[ \t])?"#
    };
}

/// Where a command starts, for tool names that are also ordinary words (`gradle zip -P …`).
macro_rules! at_command {
    () => {
        r#"(?:^|[;&|(\n]|-c[ \t]+["'])[ \t]*(?:(?:sudo|nohup|time|xargs|-exec)[ \t]+)?(?:"[^"\n]*[/\\]|'[^'\n]*[/\\]|[^\s"';&|]*[/\\])?"#
    };
}

/// Not a password: a switch (`SKIP_PASS=true`), or where to find one (`-pass env:NAME`).
fn not_a_password(value: &str) -> bool {
    let value = value.trim_end_matches(|c| ";&|),".contains(c));
    ["true", "false", "yes", "no", "on", "off", "stdin"]
        .iter()
        .any(|word| value.eq_ignore_ascii_case(word))
        || ["env:", "file:", "fd:", "pass:"]
            .iter()
            .any(|from| value.starts_with(from))
}

/// `message` with whatever looks like a credential replaced by `[redacted]`. Best effort,
/// by shape. Also what Learning asks before storing: text this would change is not learned.
pub(crate) fn redact_credentials(message: &str) -> String {
    static RULES: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
        [
            // scheme://user:password@host
            (
                r#"(?i)\b([a-z][a-z0-9+.-]*://[^/\s:@"']*:)[^@/\s"']+@"#,
                "${1}[redacted]@",
            ),
            (
                r#"(?i)\b(bearer|authorization["']?\s*[:=]\s*["']?basic)\s+[a-z0-9._~+/=-]{8,}"#,
                "${1} [redacted]",
            ),
            // password=…, "client_secret": "…", accessToken: Some("…")
            (
                r#"(?i)\b([a-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|secret[_-]?key|access[_-]?key|private[_-]?key|master[_-]?key))(["']?\s*[:=]\s*(?:Some\()?["']?)[^\s"'&,;(){}\[\]]{4,}"#,
                "${1}${2}[redacted]",
            ),
            // DEPLOY_KEY=…, MY_SECRET_VALUE=…, DB_PWD=… Upper case only: environment names.
            (
                r#"\b((?:[A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD|PASSWD)(?:_[A-Z0-9_]*)?|[A-Z0-9_]+_PWD)\s*=\s*["']?)[^\s"'$&;|<>(){}\[\]][^\s"']{2,}"#,
                "${1}[redacted]",
            ),
            // Authorization: token …, Authorization: <a bare key>
            (
                r#"(?i)\b(authorization["']?\s*[:=]\s*["']?(?:bearer|basic|token|apikey|digest))\s+[^\s"'$\[]{6,}"#,
                "${1} [redacted]",
            ),
            (
                r#"(?i)\b(authorization["']?\s*:\s*["']?)[^\s"'$\[]{16,}"#,
                "${1}[redacted]",
            ),
            // --password …, -Token …, `npm config set …_authToken …`
            (
                r#"(?i)((?:^|\s)--?[a-z0-9-]*(?:password|passwd|secret|token|api-?key|secret-?key|access-?key)\s+["']?)[^\s"'$\[(<>|&;-][^\s"']{3,}"#,
                "${1}[redacted]",
            ),
            (
                r#"(?i)\b(config(?:ure)?\s+(?:set\s+)?\S*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key)\S*\s+["']?)[^\s"'$\[(<>|&;-][^\s"']{3,}"#,
                "${1}[redacted]",
            ),
            (
                r#"(?i)\b(ConvertTo-SecureString\s+(?:-String\s+)?["'])[^"'$\[]{3,}"#,
                "${1}[redacted]",
            ),
            // Tools that take a password after a short flag. Only these: `-p` is a port or
            // "parents" almost everywhere else. mysql's is attached; a lone `-p` prompts.
            (
                r"\b((?:mysql|mysqldump|mysqladmin|mysqlsh|mysqlimport|mysqlcheck|mariadb|mariadb-dump|mariadb-admin)(?:\.exe)?\s(?:[^|;&\n]*?\s)?-p)[^\s\[]\S*",
                "${1}[redacted]",
            ),
            (
                r#"\b((?:sshpass|(?:docker|podman|az)\s+login|helm\s+registry\s+login|mongo|mongosh|sqlcmd)(?:\.exe)?\s(?:[^|;&\n]*?\s)?-[pP]\s*["']?)[^\s"'$\[-][^\s"']*"#,
                "${1}[redacted]",
            ),
            (
                r#"\b(redis-cli(?:\.exe)?\s(?:[^|;&\n]*?\s)?(?:-a|--pass)\s+["']?)[^\s"'$\[]{3,}"#,
                "${1}[redacted]",
            ),
            // curl's -u, also bundled: -su, -sSu.
            (
                concat!(
                    r#"\b(curl(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"(?:-[a-zA-Z0-9]*u|--user)[ \t=]*["']?[^\s"':\[]+:)[^\s"'$\[]{3,}"#
                ),
                "${1}[redacted]",
            ),
            // PuTTY's tools. Their `-P` is the port.
            (
                concat!(
                    r#"\b((?:plink|pscp|psftp|putty)(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"-pw[ \t]+["']?)[^\s"'$\[-][^\s"']*"#
                ),
                "${1}[redacted]",
            ),
            // 7-Zip and RAR attach it; `-p` alone asks, `-p-` never does.
            (
                concat!(
                    r"(",
                    at_command!(),
                    r#"(?:7z|7za|7zz|7zr|rar|unrar)(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"-p["']?)[^\s"'$\[-][^\s"']*"#
                ),
                "${1}[redacted]",
            ),
            // zip -P. Lower case `-p` is unzip's "to stdout".
            (
                concat!(
                    r"(",
                    at_command!(),
                    r#"(?:zip|unzip)(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"-[a-zA-Z0-9]*P[ \t]+["']?)[^\s"'$\[-][^\s"']*"#
                ),
                "${1}[redacted]",
            ),
            // openssl -pass / -passin / -passout pass:…
            (
                r#"(-pass(?:in|out)?[ \t]+["']?pass:)[^\s"'$\[]+"#,
                "${1}[redacted]",
            ),
            // openssl enc's -k (password) and -K (key)
            (
                concat!(
                    r#"\b(openssl(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"-[kK][ \t]+["']?)[^\s"'$\[-][^\s"']*"#
                ),
                "${1}[redacted]",
            ),
            // Samba's -U user%password
            (
                concat!(
                    r#"\b((?:smbclient|smbget|smbtree|smbcacls|rpcclient)(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"(?:-U|--user)[ \t=]*["']?[^\s"'%$\[]+%)[^\s"'$\[]+"#
                ),
                "${1}[redacted]",
            ),
            // OpenLDAP's -w. `-W` asks.
            (
                concat!(
                    r#"\b(ldap(?:search|add|modify|delete|passwd|whoami|compare|modrdn|exop)(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"-[xLZv]*w[ \t]*["']?)[^\s"'$\[-][^\s"']*"#
                ),
                "${1}[redacted]",
            ),
            // Mosquitto's -P. `-p` is the port.
            (
                concat!(
                    r#"\b(mosquitto_(?:pub|sub|rr)(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"-P[ \t]*["']?)[^\s"'$\[-][^\s"']*"#
                ),
                "${1}[redacted]",
            ),
            // ssh-keygen's new (-N) and old (-P) passphrase; -N "" is none.
            (
                concat!(
                    r#"\b(ssh-keygen(?:\.exe)?["']?[ \t]"#,
                    args!(),
                    r#"-q?[NP][ \t]*["']?)[^\s"'$\[-][^\s"']*"#
                ),
                "${1}[redacted]",
            ),
            // https://<token>@host
            (r"(?i)\b(https?://)[a-z0-9_-]{20,}@", "${1}[redacted]@"),
            // Keys recognisable on their own.
            (
                r"\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36}|agp_[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+)",
                "[redacted]",
            ),
            (
                r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*",
                "[redacted]",
            ),
        ]
        .into_iter()
        .map(|(pattern, with)| (Regex::new(pattern).expect("redaction pattern"), with))
        .collect()
    });

    let mut out = message.to_string();
    for (pattern, with) in RULES.iter() {
        if pattern.is_match(&out) {
            out = pattern.replace_all(&out, *with).into_owned();
        }
    }

    // Apart from the table: here the value decides, and a pattern cannot say "unless it is".
    static BY_VALUE: LazyLock<[Regex; 2]> = LazyLock::new(|| {
        [
            // db_pass=…, PGPASS=…, $env:DB_PASS = "…", BORG_PASSPHRASE=…. The name has to end
            // there, so PASSTHROUGH=, DB_PASS_FILE= and BYPASS= are not it.
            r#"\b((?:(?i:[a-z0-9_]*(?:_pass|passphrase)|pgpass|sshpass|dbpass)|PASS)[ \t]*=[ \t]*["']?)([^\s"'$&;|<>(){}\[\]][^\s"']{2,})"#,
            // -Pass …, --passphrase=…. Three characters at least, so ffmpeg's `-pass 1` stays.
            r#"(?i)((?:^|\s)--?pass(?:phrase)?(?:[ \t]+|=)["']?)([^\s"'$\[(<>|&;-][^\s"']{2,})"#,
        ]
        .map(|pattern| Regex::new(pattern).expect("redaction pattern"))
    });
    for pattern in BY_VALUE.iter() {
        if pattern.is_match(&out) {
            out = pattern
                .replace_all(&out, |found: &Captures| {
                    if not_a_password(&found[2]) {
                        found[0].to_string()
                    } else {
                        format!("{}[redacted]", &found[1])
                    }
                })
                .into_owned();
        }
    }
    out
}

/// Convenience macros for logging
#[macro_export]
macro_rules! log_debug {
    ($context:expr, $($arg:tt)*) => {
        $crate::utils::logger::log($crate::utils::logger::LogLevel::Debug, Some($context), &format!($($arg)*))
    };
    ($($arg:tt)*) => {
        $crate::utils::logger::log($crate::utils::logger::LogLevel::Debug, None, &format!($($arg)*))
    };
}

#[macro_export]
macro_rules! log_info {
    ($context:expr, $($arg:tt)*) => {
        $crate::utils::logger::log($crate::utils::logger::LogLevel::Info, Some($context), &format!($($arg)*))
    };
    ($($arg:tt)*) => {
        $crate::utils::logger::log($crate::utils::logger::LogLevel::Info, None, &format!($($arg)*))
    };
}

#[macro_export]
macro_rules! log_warn {
    ($context:expr, $($arg:tt)*) => {
        $crate::utils::logger::log($crate::utils::logger::LogLevel::Warn, Some($context), &format!($($arg)*))
    };
    ($($arg:tt)*) => {
        $crate::utils::logger::log($crate::utils::logger::LogLevel::Warn, None, &format!($($arg)*))
    };
}

#[macro_export]
macro_rules! log_error {
    ($context:expr, $($arg:tt)*) => {
        $crate::utils::logger::log($crate::utils::logger::LogLevel::Error, Some($context), &format!($($arg)*))
    };
    ($($arg:tt)*) => {
        $crate::utils::logger::log($crate::utils::logger::LogLevel::Error, None, &format!($($arg)*))
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push(store: &mut Store, message: &str) {
        store.push(LogLevel::Info, LogSource::Backend, None, message);
    }

    fn messages(snapshot: &LogSnapshot) -> Vec<&str> {
        snapshot
            .entries
            .iter()
            .map(|r| r.message.as_str())
            .collect()
    }

    #[test]
    fn a_tailer_sees_each_line_once_and_is_told_what_it_missed() {
        let mut store = Store::new(3);
        push(&mut store, "a");
        push(&mut store, "b");
        let first = store.snapshot(0);
        assert_eq!(
            (messages(&first), first.next, first.dropped),
            (vec!["a", "b"], 2, 0)
        );
        assert!(store.snapshot(first.next).entries.is_empty());

        for line in ["c", "d", "e"] {
            push(&mut store, line);
        }
        // Slow tailer: 'a' and 'b' fell out of a 3-slot ring before it read them.
        let late = store.snapshot(0);
        assert_eq!(
            (messages(&late), late.next, late.dropped),
            (vec!["c", "d", "e"], 5, 2)
        );
        assert_eq!(store.snapshot(5).dropped, 0);
        // A cursor from an earlier run starts over.
        assert_eq!(store.snapshot(900).entries.len(), 3);
    }

    #[test]
    fn the_file_gets_earlier_lines_and_rolls_over() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs").join("portal.jsonl");
        let mut store = Store::new(100);
        push(&mut store, "before the file opened");
        store.attach(LogFile::open(path.clone(), 300).unwrap());
        let text = std::fs::read_to_string(&path).unwrap();
        let first: serde_json::Value = serde_json::from_str(text.lines().next().unwrap()).unwrap();
        assert_eq!(first["message"], "before the file opened");
        assert_eq!(
            (first["level"].as_str(), first["source"].as_str()),
            (Some("INFO"), Some("backend"))
        );

        for i in 0..20 {
            push(&mut store, &format!("line {i}"));
        }
        assert!(rolled(&path, 1).ends_with("portal.1.jsonl"));
        for n in 1..=ROLLED_FILES {
            assert!(rolled(&path, n).exists(), "portal.{n}.jsonl");
        }
        assert!(!rolled(&path, ROLLED_FILES + 1).exists());
        assert!(std::fs::read_to_string(&path).unwrap().contains("line 19"));
    }

    #[test]
    fn a_panic_is_recorded_and_never_waits_for_the_lock() {
        // Other tests log meanwhile, and a panic that finds the log busy goes to the file
        // only (there is none here), so ask until it finds it free.
        let recorded = (0..500).any(|_| {
            record_panic("boom");
            std::thread::sleep(std::time::Duration::from_millis(10));
            snapshot(0).entries.iter().any(|r| {
                r.message == "boom"
                    && r.level == LogLevel::Error
                    && r.context.as_deref() == Some("panic")
            })
        });
        assert!(recorded);
        // As when the panicking thread is the one holding the log.
        let _held = store();
        record_panic("while locked");
    }

    #[test]
    fn credentials_are_redacted() {
        for (input, secret) in [
            (
                "GET with Authorization: Bearer abcdef0123456789",
                "abcdef0123456789",
            ),
            ("connect postgres://admin:hunter22@db:5432/x", "hunter22"),
            ("login password=hunter22&x=1", "hunter22"),
            (r#"body {"client_secret": "s3cr3tvalue"}"#, "s3cr3tvalue"),
            (
                r#"Creds { accessToken: Some("s3cr3tvalue") }"#,
                "s3cr3tvalue",
            ),
            ("AGENT_PLATFORM_MASTER_KEY=zzzz9999zzzz", "zzzz9999zzzz"),
        ] {
            let out = clean(input);
            assert!(!out.contains(secret), "{input} -> {out}");
            assert!(out.contains("[redacted]"), "{input} -> {out}");
        }
        // Built here so no key-shaped literal sits in the source.
        for key in [
            format!("sk-{}", "a1".repeat(12)),
            format!("ghp_{}", "b2".repeat(18)),
        ] {
            assert_eq!(
                clean(&format!("key {key} rejected")),
                "key [redacted] rejected"
            );
        }
        for plain in [
            "max_tokens=4096",
            "task-0123456789abcdefghij started",
            "http://127.0.0.1:18420/health",
        ] {
            assert_eq!(clean(plain), plain);
        }
    }

    // Command-line password forms, a block per rule: what it catches, then the ordinary
    // commands next to it that it must leave alone. None of these values is real.
    #[test]
    fn command_line_passwords_are_redacted_and_their_neighbours_are_not() {
        for command in [
            // …_PASS and friends
            "export DB_PASS=hunter22",
            "export db_pass=hunter22",
            "PGPASS=hunter22 psql -h db",
            "SSHPASS=hunter22 sshpass -e ssh host",
            "PASS=hunter22 ./deploy.sh",
            r#"$env:DB_PASS = "hunter22""#,
            "docker run -e DB_PASS=hunter22 img",
            // curl
            "curl -su bob:hunter22 https://example.com",
            "curl -sSu bob:hunter22 https://example.com",
            "curl -uubuntu:hunter22 https://example.com",
            // -pass
            "Connect-Thing -Pass hunter22",
            r#"Connect-Thing -Pass "hunter:22""#,
            "tool --pass=hunter22",
            // PuTTY
            "plink -pw hunter22 me@host",
            "pscp -P 22 -pw hunter22 a me@host:",
            // 7-Zip, RAR
            "7z a -phunter22 out.7z src",
            r#"& "C:\Program Files\7-Zip\7z.exe" x a.7z -phunter22"#,
            "unrar x -phunter22 a.rar",
            // zip
            "zip -P hunter22 out.zip a",
            "zip -rP hunter22 out.zip src",
            "unzip -P hunter22 a.zip",
            // openssl
            "openssl rsa -in k.pem -passin pass:hunter22",
            "openssl pkcs12 -export -out a.p12 -passout pass:hunter22",
            "openssl enc -aes-256-cbc -pass pass:hunter22 -in a",
            // Samba
            "smbclient //srv/share -U bob%hunter22",
            r"rpcclient -U 'CORP\bob%hunter22' srv",
            // ssh-keygen
            "ssh-keygen -t ed25519 -N hunter22 -f key",
            "ssh-keygen -p -P hunter22 -f key",
            r#"ssh-keygen -N "hunter22" -f key"#,
            // passphrases
            "BORG_PASSPHRASE=hunter22 borg list repo",
            "gpg --batch --passphrase hunter22 -d f.gpg",
            // openssl enc, OpenLDAP, Mosquitto
            "openssl enc -aes-256-cbc -k hunter22 -in a",
            "ldapsearch -x -D cn=admin -w hunter22 -b dc=example",
            "mosquitto_pub -h broker -u bob -P hunter22 -t a -m b",
            // a quoted `;` or a query's `&` does not end the command
            r#"curl -H "Content-Type: text/html; charset=utf-8" -u bob:hunter22 https://x"#,
            "curl https://example.com/?a=1&b=2 -u bob:hunter22",
            // zip where a command starts
            "cd out && zip -P hunter22 a.zip f",
            "sudo /usr/bin/zip -P hunter22 a.zip f",
            r#"bash -c "zip -P hunter22 a.zip f""#,
        ] {
            let out = redact_credentials(command);
            assert!(!out.contains("hunter"), "{command} -> {out}");
            assert!(out.contains("[redacted]"), "{command} -> {out}");
        }

        for command in [
            // …_PASS and friends
            "docker run -e PASSTHROUGH=1 img",
            "docker run -e PASSTHROUGH=true img",
            "export BYPASS=true",
            "COMPASS=north ./run",
            "export DB_PASS_FILE=/run/secrets/db",
            "export PGPASSFILE=~/.pgpass",
            "export DB_PASS=$1",
            "DB_PASS=$(pass show db) ./run",
            "$env:DB_PASS = $secret",
            r#"export DB_PASS="""#,
            // curl
            "curl -su bob https://example.com:8443/v1",
            "curl --url https://example.com:8443/v1",
            r#"curl -su "$USER:$PW" https://example.com"#,
            "sudo -u postgres psql",
            "docker run -u 1000:1000 img",
            // -pass
            "ffmpeg -i in.mp4 -pass 1 -an -f null NUL",
            "Start-Process app -PassThru",
            "Copy-Item a b -PassThru -Force",
            "Connect-Thing -Pass $secret",
            "Connect-Thing -Pass (Read-Host)",
            // PuTTY
            "plink -P 22 me@host",
            "pscp -P 22 a me@host:",
            // 7-Zip, RAR
            "7z a out.7z src",
            "7z x a.7z -p",
            "unrar x -p- a.rar",
            "7z x a.7z -p$env:PW",
            "scp backup.rar -p host:",
            // zip
            "zip -r out.zip src",
            "unzip -p a.zip readme.txt",
            "gzip -P 4 file",
            "./gradlew zip -Pversion=1.2",
            "mvn assembly:zip -P release",
            "grep -P 'a+' file",
            // openssl
            "openssl enc -d -in a -pass env:BACKUP_PW",
            "openssl enc -d -in a -pass file:pw.txt",
            "openssl enc -d -in a -pass stdin",
            "openssl rsa -in k.pem -passin file:pw.txt",
            "openssl rsa -in k.pem -passin pass:$PW",
            // Samba
            "smbclient //srv/share -U bob",
            "smbclient -L host -N",
            "smbclient //srv/share -U %USERNAME%",
            // ssh-keygen
            r#"ssh-keygen -t ed25519 -N "" -f key"#,
            "ssh-keygen -t ed25519 -N '' -f key",
            r#"ssh-keygen -t ed25519 -N '""' -f key"#,
            "ssh-keygen -p -f key",
            "ssh-keygen -s ca -I id -n bob key.pub",
            "ssh -N -L 8080:localhost:80 host",
            "ssh -p 22 host",
            "mkdir -p x",
            // switches that end in _PASS
            "make SKIP_PASS=true",
            "ENABLE_FIRST_PASS=true make",
            "docker run -e NO_PASS=true img",
            // another tool's -P, another line, another command
            "./gradlew zip -P release=1",
            "tool --pass\nnpm install",
            "curl -fsS https://x && docker run -u 1000:1000 img",
            "curl -s https://x; docker run -u 1000:1000 img",
            // neighbours of the added rules
            "BORG_PASSPHRASE=$PW borg list repo",
            "gpg --passphrase-file pw.txt -d f.gpg",
            "openssl enc -d -kfile pw.txt -in a",
            "ldapsearch -x -W -D cn=admin",
            "mosquitto_pub -h broker -p 1883 -t a -m b",
        ] {
            assert_eq!(redact_credentials(command), command);
        }
    }

    #[test]
    fn a_long_message_is_cut_on_a_char_boundary() {
        let out = clean(&"é".repeat(MAX_MESSAGE_BYTES));
        assert!(out.ends_with("bytes cut]"));
        assert!(out.len() < MAX_MESSAGE_BYTES + 40);
    }

    #[test]
    fn prints_take_their_context_from_a_tag_or_the_domain() {
        assert_eq!(
            split_tag("[daemon] listening"),
            Some(("daemon", "listening"))
        );
        assert_eq!(split_tag("[1, 2] numbers"), None);
        assert_eq!(split_tag("no tag"), None);
        assert_eq!(
            module_context("portal_core::domains::coder::service"),
            "coder"
        );
        assert_eq!(module_context("portal_desktop_lib::daemon"), "daemon");
    }
}
