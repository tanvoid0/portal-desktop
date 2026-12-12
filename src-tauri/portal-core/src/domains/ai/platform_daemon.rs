//! Pure pieces of owning `agent-platformd`: where its data lives, its master
//! key, the environment it is spawned with, and the attach/spawn/foreign
//! decision. Ported from agent-platform's `desktop/crates/app/src/shell.rs`.
//! No Tauri here — the host (`src-tauri`) does the actual spawn and kill.
//!
//! The daemon reads everything from env and has no args. [`daemon_env`] sets the
//! master key to *empty*, which is "no key": the daemon answers loopback callers
//! with no token, like Ollama and LM Studio (agent-platform ADR 0021). It is set
//! rather than left unset because the daemon's `.env` loader only fills gaps, so
//! an unset variable would let a developer `.env` decide what the API trusts.
//! The daemon refuses to bind beyond loopback without a key, and
//! [`daemon_env`] pins it to 127.0.0.1, so open here means open to this machine.

use crate::app_paths::DEV;
use rand::RngCore;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Port of a plain-http loopback base URL with an explicit port: the only
/// addresses portal starts a daemon on, or sends the install key to unasked.
pub fn local_port(base: &str) -> Option<u16> {
    let rest = base.trim().strip_prefix("http://")?.trim_end_matches('/');
    let (host, port) = rest.rsplit_once(':')?;
    if host != "127.0.0.1" && host != "localhost" {
        return None;
    }
    port.parse().ok().filter(|p| *p != 0)
}

/// Agent-platform's own `APP_DIR`: reusing it verbatim is what adopts the
/// user's existing database, key, workspaces and tokens.
const APP_DIR: &str = "com.tanvoid0.agentplatform";

/// Preferred port of the release channel's daemon.
pub const RELEASE_PORT: u16 = 18410;
/// Preferred port of the dev channel's daemon.
///
/// A port per channel, because [`data_dir`] is per channel: one database, one
/// daemon, one port. They used to share 18410 while their data dirs differed,
/// so whichever portal spawned first decided which database *everyone* used and
/// a debug build could end up writing the release AI data the `.dev` dir exists
/// to protect.
pub const DEV_PORT: u16 = 18411;

/// Ports portal hands out itself. A stored base URL on one of these is the
/// default carried over from an earlier run — not a port the user chose — so it
/// is resolved again for this channel. Any other loopback port *is* a choice
/// (Settings → AI) and is never moved.
const MANAGED_PORTS: [u16; 2] = [RELEASE_PORT, DEV_PORT];

/// How many ports above the preferred one a spawn will try before giving up.
const PORT_WINDOW: u16 = 20;

/// This channel's preferred port.
pub fn preferred_port() -> u16 {
    if DEV {
        DEV_PORT
    } else {
        RELEASE_PORT
    }
}

/// This channel's preferred base URL, used when nothing is recorded.
pub fn default_base() -> String {
    format!("http://127.0.0.1:{}", preferred_port())
}

/// Whether `base` names a port portal chose for itself rather than one the user
/// typed. A remote address is not managed either: it is never ours to start.
pub fn is_managed(base: &str) -> bool {
    local_port(base).is_some_and(|p| MANAGED_PORTS.contains(&p))
}

#[cfg(windows)]
pub const DAEMON_EXE: &str = "agent-platformd.exe";
#[cfg(not(windows))]
pub const DAEMON_EXE: &str = "agent-platformd";

/// What `/health` and a keyed status request told us about the port.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PortProbe {
    Unreachable,
    /// Healthy and accepts our master key (or is an open pre-ADR-0019 daemon).
    AcceptsKey,
    /// Healthy but rejects our key: someone else's server (ADR 0020).
    RejectsKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Spawn,
    Attach,
    Foreign,
}

pub fn decide(probe: PortProbe) -> Action {
    match probe {
        PortProbe::Unreachable => Action::Spawn,
        PortProbe::AcceptsKey => Action::Attach,
        PortProbe::RejectsKey => Action::Foreign,
    }
}

/// `%APPDATA%/com.tanvoid0.agentplatform` in a release build; a `.dev` sibling in
/// a debug build so a dev portal never writes to the release AI database.
/// `AGENT_PLATFORM_APP_DIR` overrides both.
///
/// This is the channel: one database, one daemon, one port
/// ([`preferred_port`]). Every portal instance of a channel shares all three —
/// a second dev instance attaches to the dev daemon rather than starting its
/// own, which is what keeps one writer on the dev database.
// ponytail: a fresh `.dev` dir, no first-launch copy from the release dir like
// `app_paths::seed_identifiers` does for portal's own DB. Add if devs want real data.
pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("AGENT_PLATFORM_APP_DIR") {
        return PathBuf::from(dir);
    }
    let name = if DEV {
        format!("{APP_DIR}.dev")
    } else {
        APP_DIR.to_string()
    };
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(name)
}

/// Replace a file in one step (write beside, fsync, rename): a half-written key
/// reads as a valid-looking wrong one and locks us out of our own data. Readers
/// never see a truncated file either.
pub(crate) fn write_atomic(path: &Path, contents: &str) -> std::io::Result<()> {
    // Unique per call: two writers sharing a temp file could publish a half-written one.
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(contents.as_bytes())?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// `<dir>/master.key`: reuse a non-empty one (keeps existing tokens valid),
/// else 32 random bytes as lowercase hex.
pub fn load_or_create_key(dir: &Path) -> std::io::Result<String> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join("master.key");
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let existing = existing.trim();
        if !existing.is_empty() {
            return Ok(existing.to_string());
        }
    }
    let mut raw = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    let key: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    write_atomic(&path, &key)?;
    Ok(key)
}

/// Where the daemon ended up, written by whichever portal spawned it.
///
/// It lives in [`data_dir`] — beside the database it describes — and not in
/// portal's own config dir, because the record belongs to the *channel*: every
/// dev instance has its own config dir (`.instance-N`), so a sibling could
/// never find a file written there, and all of them share this one daemon and
/// this one database. Same shape as portal's `daemon.json`: the port is a
/// preference, what actually got bound is written down, and a reader checks the
/// pid before trusting it.
const RECORD_FILE: &str = "portal-daemon.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Record {
    pub port: u16,
    pub pid: u32,
}

pub fn record_path(dir: &Path) -> PathBuf {
    dir.join(RECORD_FILE)
}

/// Whether a process with that id is still around. A record left behind by a
/// crash names a port that may since belong to anything.
fn pid_alive(pid: u32) -> bool {
    let mut sys = sysinfo::System::new();
    sys.refresh_process_specifics(
        sysinfo::Pid::from_u32(pid),
        sysinfo::ProcessRefreshKind::new(),
    )
}

/// The recorded daemon, when the file parses and its process is alive.
pub fn read_record(dir: &Path) -> Option<Record> {
    let body = std::fs::read_to_string(record_path(dir)).ok()?;
    let v: serde_json::Value = serde_json::from_str(&body).ok()?;
    let port = u16::try_from(v["port"].as_u64()?).ok().filter(|p| *p != 0)?;
    let pid = u32::try_from(v["pid"].as_u64()?).ok().filter(|p| *p != 0)?;
    pid_alive(pid).then_some(Record { port, pid })
}

/// Record a daemon we just started. Best effort: a missing record only costs
/// the next reader a fall back to [`preferred_port`].
pub fn write_record(dir: &Path, port: u16, pid: u32) {
    let body = serde_json::json!({
        "port": port,
        "pid": pid,
        "channel": if DEV { "dev" } else { "release" },
        "base_url": format!("http://127.0.0.1:{port}"),
    });
    if let Err(e) = std::fs::create_dir_all(dir)
        .and_then(|()| write_atomic(&record_path(dir), &format!("{body:#}\n")))
    {
        eprintln!("[agent-platformd] could not record the port: {e}");
    }
}

/// Drop the record, on the way out or when the daemon we recorded is gone.
pub fn remove_record(dir: &Path) {
    if let Err(e) = std::fs::remove_file(record_path(dir)) {
        if e.kind() != std::io::ErrorKind::NotFound {
            eprintln!("[agent-platformd] could not remove the record: {e}");
        }
    }
}

/// Where this channel's daemon is: the recorded port, else the preferred one.
/// The one lookup every client shares, so none of them names a port.
pub fn resolve_base() -> String {
    match read_record(&data_dir()) {
        Some(r) => format!("http://127.0.0.1:{}", r.port),
        None => default_base(),
    }
}

/// The base URL to actually use, given what a caller has stored. A deliberate
/// address — remote, or a loopback port the user typed — wins; anything else is
/// resolved for this channel (see [`is_managed`]).
pub fn effective_base(stored: Option<&str>) -> String {
    stored
        .map(str::trim)
        .filter(|s| !s.is_empty() && !is_managed(s))
        .map(|s| s.trim_end_matches('/').to_string())
        .unwrap_or_else(resolve_base)
}

/// A port to spawn on: `preferred`, else the first free one above it. Binding
/// and dropping the listener is the only way to ask, so this is a hint, not a
/// reservation — the spawn can still lose the race, which it reports.
///
/// Nothing is ever killed to free a port.
pub fn free_port(preferred: u16) -> Option<u16> {
    (preferred..preferred.saturating_add(PORT_WINDOW))
        .find(|p| std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok())
}

/// The full environment for the daemon. `database_url` is empty for the local
/// SQLite file: present-but-empty is deliberate, a developer `.env` only fills
/// gaps and must not point a desktop install at someone's Postgres. The master
/// key is present-but-empty for the same reason, and is what makes the daemon
/// open on loopback; it stays bound to 127.0.0.1 so that is all it is open to.
pub fn daemon_env(data_dir: &Path, port: u16, database_url: &str) -> Vec<(String, String)> {
    let p = |name: &str| data_dir.join(name).to_string_lossy().into_owned();
    [
        ("AGENT_PLATFORM_HOST", "127.0.0.1".to_string()),
        ("AGENT_PLATFORM_PORT", port.to_string()),
        ("AGENT_PLATFORM_MASTER_KEY", String::new()),
        ("AGENT_PLATFORM_ENV", "development".to_string()),
        ("AGENT_PLATFORM_DB_PATH", p("agent_platform.db")),
        ("AGENT_PLATFORM_WORKSPACE_ROOT", p("workspaces")),
        ("MODEL_OPS_DATA_DIR", p("model-ops")),
        ("MEDIA_DATA_DIR", p("media")),
        ("CONFIG_DIR", p("llm")),
        ("AGENT_PLATFORM_CLOUD_SESSION", p("cloud.session.json")),
        ("DATABASE_URL", database_url.to_string()),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v))
    .collect()
}

/// Dir the host registers once at startup: where the bundled sidecar sits.
static SIDECAR_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn set_sidecar_dir(dir: PathBuf) {
    let _ = SIDECAR_DIR.set(dir);
}

/// Binary to spawn: explicit env override, then the bundled sidecar, then a
/// locally built `agent-platformd` (dev, no network fetch needed).
pub fn daemon_exe() -> Option<PathBuf> {
    resolve_exe(
        std::env::var_os("AGENT_PLATFORM_DAEMON_EXE").map(PathBuf::from),
        SIDECAR_DIR.get().map(|d| d.join(DAEMON_EXE)),
        dev_build_exe(),
    )
}

fn resolve_exe(
    env: Option<PathBuf>,
    sidecar: Option<PathBuf>,
    dev: Option<PathBuf>,
) -> Option<PathBuf> {
    // An explicit override that points nowhere is an error to surface, not a
    // reason to silently run some other binary.
    if let Some(p) = env {
        return p.is_file().then_some(p);
    }
    [sidecar, dev].into_iter().flatten().find(|p| p.is_file())
}

/// `../../ai/agentic-ai/agent-platform/target/debug/agent-platformd` relative to
/// this repo's checkout: dev builds only, release never guesses sibling repos.
fn dev_build_exe() -> Option<PathBuf> {
    if !DEV {
        return None;
    }
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2)?;
    let root = repo
        .parent()?
        .parent()?
        .join("ai/agentic-ai/agent-platform/target");
    ["debug", "release"]
        .iter()
        .map(|p| root.join(p).join(DAEMON_EXE))
        .find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get<'a>(env: &'a [(String, String)], k: &str) -> &'a str {
        &env.iter().find(|(n, _)| n == k).unwrap().1
    }

    #[test]
    fn env_points_everything_under_the_data_dir_and_opens_loopback_with_an_empty_key() {
        let dir = Path::new("data");
        let env = daemon_env(dir, 18410, "");
        // Open only because it is loopback: the two have to move together.
        assert_eq!(get(&env, "AGENT_PLATFORM_HOST"), "127.0.0.1");
        assert_eq!(get(&env, "AGENT_PLATFORM_PORT"), "18410");
        // Present and empty, not absent: the daemon's `.env` loader only fills gaps.
        assert!(env.iter().any(|(k, _)| k == "AGENT_PLATFORM_MASTER_KEY"));
        assert_eq!(get(&env, "AGENT_PLATFORM_MASTER_KEY"), "");
        assert_eq!(get(&env, "DATABASE_URL"), "");
        for k in [
            "AGENT_PLATFORM_DB_PATH",
            "AGENT_PLATFORM_WORKSPACE_ROOT",
            "MODEL_OPS_DATA_DIR",
            "MEDIA_DATA_DIR",
            "CONFIG_DIR",
            "AGENT_PLATFORM_CLOUD_SESSION",
        ] {
            assert!(Path::new(get(&env, k)).starts_with(dir), "{k}");
        }
        assert!(get(&env, "AGENT_PLATFORM_CLOUD_SESSION").ends_with("cloud.session.json"));
    }

    #[test]
    fn key_is_created_once_then_reused() {
        let dir = tempfile::tempdir().unwrap();
        let a = load_or_create_key(dir.path()).unwrap();
        assert_eq!(a.len(), 64);
        assert!(a
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_uppercase()));
        assert_eq!(load_or_create_key(dir.path()).unwrap(), a);

        // An existing key (the user's current install) is adopted, trimmed.
        std::fs::write(dir.path().join("master.key"), " existing\n").unwrap();
        assert_eq!(load_or_create_key(dir.path()).unwrap(), "existing");

        // Empty file is regenerated, not adopted.
        std::fs::write(dir.path().join("master.key"), "").unwrap();
        assert_eq!(load_or_create_key(dir.path()).unwrap().len(), 64);
    }

    #[test]
    fn only_loopback_http_with_a_port_is_local() {
        assert_eq!(local_port("http://127.0.0.1:18410"), Some(18410));
        assert_eq!(local_port("http://localhost:19000/"), Some(19000));
        for other in [
            "http://192.168.1.5:18410",
            "https://127.0.0.1:18410",
            "http://127.0.0.1",
            "http://127.0.0.1:0",
            "http://127.0.0.1:99999",
            "http://127.0.0.1:1@evil.test:80",
            "http://evil.test/127.0.0.1:18410",
        ] {
            assert_eq!(local_port(other), None, "{other}");
        }
    }

    /// The port follows the data dir. Sharing one port across channels is what
    /// let a debug build end up on the release database.
    #[test]
    fn the_two_channels_prefer_different_ports() {
        assert_ne!(RELEASE_PORT, DEV_PORT);
        assert_eq!(preferred_port(), if DEV { DEV_PORT } else { RELEASE_PORT });
        assert_eq!(default_base(), format!("http://127.0.0.1:{}", preferred_port()));
        assert!(is_managed(&default_base()));
    }

    /// Both channels' defaults are ours to re-resolve; a port the user typed,
    /// and any remote address, are not.
    #[test]
    fn only_portals_own_ports_are_managed() {
        assert!(is_managed("http://127.0.0.1:18410"));
        assert!(is_managed("http://localhost:18411"));
        for theirs in [
            "http://127.0.0.1:19000",
            "http://192.168.1.5:18410",
            "https://127.0.0.1:18410",
            "",
        ] {
            assert!(!is_managed(theirs), "{theirs}");
        }
    }

    #[test]
    fn a_deliberate_base_wins_and_a_default_one_is_resolved() {
        // Chosen: kept verbatim, trailing slash trimmed.
        assert_eq!(
            effective_base(Some("http://127.0.0.1:19000/")),
            "http://127.0.0.1:19000"
        );
        assert_eq!(
            effective_base(Some("https://ai.example.test")),
            "https://ai.example.test"
        );
        // Absent, blank, or a port portal hands out: resolved for this channel.
        for stored in [None, Some(""), Some("  "), Some("http://127.0.0.1:18410")] {
            assert_eq!(effective_base(stored), resolve_base(), "{stored:?}");
        }
    }

    #[test]
    fn the_record_round_trips_and_a_dead_one_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read_record(dir.path()), None);

        let me = std::process::id();
        write_record(dir.path(), 18999, me);
        assert_eq!(
            read_record(dir.path()),
            Some(Record {
                port: 18999,
                pid: me
            })
        );
        // Every client reads the same file, so the resolved base follows it.
        assert_eq!(record_path(dir.path()).file_name().unwrap(), RECORD_FILE);

        // A record left by a crash: the port may belong to anything by now.
        write_record(dir.path(), 18999, 0);
        assert_eq!(read_record(dir.path()), None);
        std::fs::write(record_path(dir.path()), "{\"port\":0,\"pid\":1}").unwrap();
        assert_eq!(read_record(dir.path()), None);
        std::fs::write(record_path(dir.path()), "not json").unwrap();
        assert_eq!(read_record(dir.path()), None);

        remove_record(dir.path());
        assert!(!record_path(dir.path()).exists());
        // Removing one that is not there is not an error.
        remove_record(dir.path());
    }

    #[test]
    fn a_held_port_moves_up_and_nothing_is_killed() {
        let held = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = held.local_addr().unwrap().port();
        let moved = free_port(port).unwrap();
        assert!(moved > port, "{moved} should be above {port}");
        // The holder is still listening: a port is taken, never taken over.
        assert!(held.local_addr().is_ok());
        drop(held);
        assert_eq!(free_port(port), Some(port));
    }

    #[test]
    fn attach_spawn_or_foreign() {
        assert_eq!(decide(PortProbe::Unreachable), Action::Spawn);
        assert_eq!(decide(PortProbe::AcceptsKey), Action::Attach);
        assert_eq!(decide(PortProbe::RejectsKey), Action::Foreign);
    }

    #[test]
    fn exe_resolution_order() {
        let dir = tempfile::tempdir().unwrap();
        let f = |n: &str| {
            let p = dir.path().join(n);
            std::fs::write(&p, "").unwrap();
            p
        };
        let (env, side, dev) = (f("env"), f("side"), f("dev"));
        let missing = dir.path().join("nope");
        assert_eq!(
            resolve_exe(Some(env.clone()), Some(side.clone()), Some(dev.clone())),
            Some(env)
        );
        assert_eq!(
            resolve_exe(None, Some(side.clone()), Some(dev.clone())),
            Some(side)
        );
        assert_eq!(
            resolve_exe(None, Some(missing.clone()), Some(dev.clone())),
            Some(dev)
        );
        // A bad override does not fall through to another binary.
        assert_eq!(
            resolve_exe(Some(missing.clone()), Some(f("s2")), None),
            None
        );
        assert_eq!(resolve_exe(None, Some(missing), None), None);
    }
}
