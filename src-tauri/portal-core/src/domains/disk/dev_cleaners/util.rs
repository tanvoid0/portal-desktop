//! Plumbing shared by the cleaners that shell out, walk folders or look at
//! running processes: a command runner with a timeout, a git wrapper, process
//! snapshots, path comparison and a small parallel map.

use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime};

use crate::process_ext::NoWindowExt;

// ── Commands ────────────────────────────────────────────────────────────────

pub struct CmdOutput {
    pub success: bool,
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

impl CmdOutput {
    /// stderr, else stdout, else `fallback` — what to show when a command failed.
    pub fn message(&self, fallback: &str) -> String {
        let err = self.stderr.trim();
        let out = self.stdout.trim();
        if !err.is_empty() {
            err.to_string()
        } else if !out.is_empty() {
            out.to_string()
        } else {
            fallback.to_string()
        }
    }
}

fn drain<R: Read + Send + 'static>(r: Option<R>) -> Option<JoinHandle<Vec<u8>>> {
    r.map(|mut r| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = r.read_to_end(&mut buf);
            buf
        })
    })
}

fn collect(h: Option<JoinHandle<Vec<u8>>>) -> String {
    h.and_then(|h| h.join().ok())
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default()
}

/// Runs a program to completion, killing it if it outlives `timeout`. Output is
/// drained on threads so a chatty child cannot fill a pipe and hang.
pub fn run_cmd(
    program: &str,
    args: &[&str],
    cwd: Option<&Path>,
    env: &[(&str, &str)],
    timeout: Duration,
) -> Result<CmdOutput, String> {
    let mut cmd = Command::new(program);
    cmd.no_window();
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    for (k, v) in env {
        cmd.env(k, v);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("{program} could not start: {e}"))?;
    let out = drain(child.stdout.take());
    let err = drain(child.stderr.take());

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "{program} did not finish within {} s and was stopped",
                    timeout.as_secs()
                ));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(format!("waiting for {program} failed: {e}")),
        }
    };
    Ok(CmdOutput {
        success: status.success(),
        code: status.code(),
        stdout: collect(out),
        stderr: collect(err),
    })
}

const GIT_TIMEOUT: Duration = Duration::from_secs(120);

/// `git <args>` in `dir`, never prompting and never taking optional locks (a
/// scan must not collide with the user's own git). Returns the raw output.
pub fn git_raw(dir: &Path, args: &[&str], timeout: Duration) -> Result<CmdOutput, String> {
    let mut full = vec!["-c", "core.quotepath=false"];
    full.extend_from_slice(args);
    run_cmd(
        "git",
        &full,
        Some(dir),
        &[("GIT_OPTIONAL_LOCKS", "0"), ("GIT_TERMINAL_PROMPT", "0")],
        timeout,
    )
}

/// Stdout of a git command that must succeed.
pub fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = git_raw(dir, args, GIT_TIMEOUT)?;
    if out.success {
        Ok(out.stdout)
    } else {
        Err(out.message(&format!("git {} failed", args.join(" "))))
    }
}

pub fn git_available() -> bool {
    run_cmd("git", &["--version"], None, &[], Duration::from_secs(20))
        .map(|o| o.success)
        .unwrap_or(false)
}

// ── Processes ───────────────────────────────────────────────────────────────

pub struct ProcInfo {
    pub name: String,
    pub pid: u32,
    pub cwd: Option<PathBuf>,
    pub exe: Option<PathBuf>,
}

impl ProcInfo {
    /// True if this process runs from, or has its working folder in, `dir`.
    pub fn is_inside(&self, dir: &Path) -> bool {
        self.cwd.as_deref().is_some_and(|p| within(p, dir))
            || self.exe.as_deref().is_some_and(|p| within(p, dir))
    }

    /// Name without `.exe`, lowercase.
    pub fn short_name(&self) -> String {
        let n = self.name.to_lowercase();
        n.strip_suffix(".exe").unwrap_or(&n).to_string()
    }
}

pub fn processes() -> Vec<ProcInfo> {
    use sysinfo::{ProcessRefreshKind, System, UpdateKind};
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        ProcessRefreshKind::new()
            .with_cwd(UpdateKind::Always)
            .with_exe(UpdateKind::Always),
    );
    sys.processes()
        .values()
        .map(|p| ProcInfo {
            name: p.name().to_string(),
            pid: p.pid().as_u32(),
            cwd: p.cwd().map(Path::to_path_buf),
            exe: p.exe().map(Path::to_path_buf),
        })
        .collect()
}

// ── Paths ───────────────────────────────────────────────────────────────────

/// A comparison key: forward slashes, no `\\?\` prefix, no trailing slash,
/// lowercase on Windows.
pub fn norm(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    let s = s
        .strip_prefix("//?/")
        .or_else(|| s.strip_prefix("//./"))
        .or_else(|| s.strip_prefix("/??/"))
        .unwrap_or(&s)
        .trim_end_matches('/')
        .to_string();
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

/// True if `child` is `root` or nested inside it. A root with no components
/// (`/`) matches nothing, so a stray empty path can never mean "everything".
pub fn within(child: &Path, root: &Path) -> bool {
    let (c, r) = (norm(child), norm(root));
    !r.is_empty() && (c == r || c.starts_with(&format!("{r}/")))
}

/// `base`/`rel` with `.` and `..` resolved by text, for a link target that is
/// relative to the folder holding the link.
pub fn lexical_join(base: &Path, rel: &Path) -> PathBuf {
    let mut out = if rel.is_absolute() {
        PathBuf::new()
    } else {
        base.to_path_buf()
    };
    for c in rel.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

// ── Tree facts ──────────────────────────────────────────────────────────────

pub struct TreeInfo {
    pub bytes: u64,
    pub files: u64,
    /// Something at or after the cutoff was seen; the totals are then partial.
    pub recent: bool,
    /// Newest modification or creation time seen (None for an empty tree).
    pub newest: Option<SystemTime>,
}

/// When something last changed or appeared: a file copied or unpacked keeps its
/// old modification time but is new, so the creation time counts too.
pub fn stamp(meta: &std::fs::Metadata) -> Option<SystemTime> {
    match (meta.modified().ok(), meta.created().ok()) {
        (Some(m), Some(c)) => Some(m.max(c)),
        (m, c) => m.or(c),
    }
}

/// Size, file count and newest modification or creation time under `path`, never following
/// links, stopping early once anything at or after `cutoff` turns up. Folders
/// deeper than `max_depth` are not entered; `dirs_count` makes a folder's own
/// modification time count as a touch (for a file-only rule leave it false).
pub fn tree_info(path: &Path, cutoff: SystemTime, max_depth: usize, dirs_count: bool) -> TreeInfo {
    let mut info = TreeInfo {
        bytes: 0,
        files: 0,
        recent: false,
        newest: None,
    };
    let touch = |info: &mut TreeInfo, t: Option<SystemTime>| {
        if let Some(t) = t {
            if info.newest.is_none_or(|n| t > n) {
                info.newest = Some(t);
            }
            if t >= cutoff {
                info.recent = true;
            }
        }
    };

    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return info;
    };
    if !meta.is_dir() {
        info.bytes = if meta.is_file() { meta.len() } else { 0 };
        info.files = 1;
        touch(&mut info, stamp(&meta));
        return info;
    }
    if dirs_count {
        touch(&mut info, stamp(&meta));
    }
    let mut stack = vec![(path.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            let meta = entry.metadata().ok();
            if ft.is_dir() {
                if dirs_count {
                    touch(&mut info, meta.as_ref().and_then(stamp));
                }
                if depth < max_depth {
                    stack.push((entry.path(), depth + 1));
                }
            } else {
                info.files += 1;
                if ft.is_file() {
                    info.bytes += meta.as_ref().map_or(0, |m| m.len());
                }
                touch(&mut info, meta.as_ref().and_then(stamp));
            }
            if info.recent {
                return info;
            }
        }
    }
    info
}

// ── Parallelism ─────────────────────────────────────────────────────────────

/// `items.iter().map(f)` on up to `threads` threads, results in input order.
pub fn par_map<T: Sync, R: Send>(
    items: &[T],
    threads: usize,
    f: impl Fn(&T) -> R + Sync,
) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let results: Mutex<Vec<(usize, R)>> = Mutex::new(Vec::with_capacity(items.len()));
    std::thread::scope(|s| {
        for _ in 0..threads.clamp(1, items.len().max(1)) {
            s.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some(item) = items.get(i) else { break };
                let r = f(item);
                results
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push((i, r));
            });
        }
    });
    let mut v = results.into_inner().unwrap_or_else(PoisonError::into_inner);
    v.sort_by_key(|(i, _)| *i);
    v.into_iter().map(|(_, r)| r).collect()
}

/// The folders the user keeps out of cleaning, as the last scan in this process
/// saw them. `DevCleaner::clean` gets no scan context, so a cleaner that must
/// honour the list at clean time asks here.
static PROTECTED: Mutex<Option<Vec<String>>> = Mutex::new(None);

pub fn remember_protected(list: &[String]) {
    *PROTECTED.lock().unwrap_or_else(PoisonError::into_inner) = Some(list.to_vec());
}

/// None until a scan has run in this process: the list is then not known.
pub fn remembered_protected() -> Option<Vec<String>> {
    PROTECTED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
}

/// A directory link (junction on Windows, symlink elsewhere) for tests; false
/// when the machine would not make one.
#[cfg(test)]
pub fn make_dir_link(link: &Path, target: &Path) -> bool {
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .is_ok_and(|o| o.status.success())
    }
    #[cfg(not(windows))]
    {
        std::os::unix::fs::symlink(target, link).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn within_is_component_wise_and_ignores_verbatim_prefix() {
        let root = Path::new(r"D:\work\app");
        assert!(within(Path::new(r"D:\work\app"), root));
        assert!(within(Path::new(r"D:\work\app\src\x.rs"), root));
        assert!(within(Path::new(r"\\?\D:\work\app\src"), root));
        assert!(!within(Path::new(r"D:\work\app2"), root));
        assert!(!within(Path::new(r"D:\work"), root));
        assert!(!within(Path::new("anything"), Path::new("")));
    }

    #[test]
    fn lexical_join_resolves_dots() {
        let base = Path::new("a/b");
        assert_eq!(lexical_join(base, Path::new("../c")), PathBuf::from("a/c"));
        assert_eq!(
            lexical_join(base, Path::new("./d/e")),
            PathBuf::from("a/b/d/e")
        );
    }

    #[test]
    fn par_map_keeps_order() {
        let items: Vec<u32> = (0..50).collect();
        let out = par_map(&items, 4, |n| n * 2);
        assert_eq!(out, (0..50).map(|n| n * 2).collect::<Vec<_>>());
        assert!(par_map(&Vec::<u32>::new(), 4, |n| *n).is_empty());
    }

    #[test]
    fn tree_info_sums_files_and_flags_recent() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("a/b")).unwrap();
        std::fs::write(d.path().join("a/b/x"), vec![0u8; 100]).unwrap();
        std::fs::write(d.path().join("y"), vec![0u8; 20]).unwrap();

        let future = SystemTime::now() + Duration::from_secs(3600);
        let old = tree_info(d.path(), future, usize::MAX, false);
        assert!(!old.recent);
        assert_eq!((old.bytes, old.files), (120, 2));
        assert!(old.newest.is_some());

        let past = SystemTime::now() - Duration::from_secs(3600);
        assert!(tree_info(d.path(), past, usize::MAX, false).recent);
    }

    #[test]
    fn run_cmd_reports_a_program_that_is_not_there() {
        let missing = run_cmd(
            "portal-no-such-program",
            &[],
            None,
            &[],
            Duration::from_secs(5),
        );
        assert!(missing.is_err());
    }
}
