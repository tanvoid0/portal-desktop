//! Who this running backend is, and what proves a caller may use it.
//!
//! **A port says where an instance is. It never says who may use it.** A debug
//! build used to trust any page served from any loopback port, which made every
//! web app on the machine a client of a backend that can run terminals and read
//! the vault. The port also used to be fixed, so a second instance — or another
//! program that got there first — left Portal with no port at all and one line
//! in the log about it.
//!
//! So each running backend:
//!
//! - mints a secret at start ([`secret`]), 32 random bytes as hex;
//! - takes any free port when the one it prefers is held (`daemon::bind_loopback`);
//! - writes both, with its own identity, to `daemon.json` in its data dir
//!   ([`write`]), and deletes it on the way out ([`remove`]).
//!
//! A program on this PC finds the instance it wants by reading that file, checks
//! the process is alive and that `/health` names the same instance (which catches
//! a file left behind by a crash whose port now belongs to something else), and
//! sends the secret in `X-Portal-Secret`.
//!
//! The secret is never logged, never put in a URL, and never handed to a page.
//! The dev server adds it to its own page's calls (see `vite.config.ts`), which
//! is why a page there needs no secret of its own and a page on any other port
//! gets nowhere.
//!
//! What this does not stop: a malicious program running as you can read the file.
//! It keeps out web pages, other accounts on the machine, and programs that
//! connect to the port by accident.

use std::path::PathBuf;
use std::sync::OnceLock;

/// The header a local program proves itself with.
pub const SECRET_HEADER: &str = "x-portal-secret";

/// Where this instance's `daemon.json` lives: its identifier's own directory, so
/// instances never share one. The identifier already carries `.dev` and
/// `.instance-N` (see `app_paths::app_identifier`).
pub fn file_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(crate::app_paths::app_identifier())
        .join("daemon.json")
}

/// This instance's secret, minted once per run.
///
/// A debug build accepts one from `PORTAL_DAEMON_SECRET` so the dev launcher can
/// pick it, the vite proxy can use it, and a Rust rebuild mid-session does not
/// invalidate the page's. A release build ignores the variable: nothing outside
/// the process should be able to choose what proves a caller.
pub fn secret() -> &'static str {
    static SECRET: OnceLock<String> = OnceLock::new();
    SECRET.get_or_init(|| {
        if crate::app_paths::DEV {
            if let Some(given) = std::env::var("PORTAL_DAEMON_SECRET")
                .ok()
                .filter(|s| s.len() >= 32)
            {
                return given;
            }
        }
        use rand::RngCore;
        let mut bytes = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut bytes);
        hex::encode(bytes)
    })
}

/// Whether `candidate` is this instance's secret. Compared in constant time, so
/// a caller cannot learn it one byte at a time from how long an answer took.
pub fn secret_matches(candidate: &str) -> bool {
    let expected = secret().as_bytes();
    let candidate = candidate.as_bytes();
    if expected.len() != candidate.len() {
        return false;
    }
    expected
        .iter()
        .zip(candidate)
        .fold(0u8, |acc, (a, b)| acc | (a ^ b))
        == 0
}

/// Write `daemon.json` for the port actually bound.
///
/// Beside-and-rename, so a reader never sees half a file. On unix the file is
/// owner-only; on Windows the folder is already private to the user.
pub fn write(port: u16) {
    let path = file_path();
    let Some(dir) = path.parent() else { return };
    if let Err(e) = std::fs::create_dir_all(dir) {
        eprintln!("[daemon] could not create {}: {e}", dir.display());
        return;
    }
    let body = serde_json::json!({
        "instance": crate::app_paths::app_identifier(),
        "port": port,
        "pid": std::process::id(),
        "secret": secret(),
        "version": env!("CARGO_PKG_VERSION"),
    });
    let temp = path.with_extension("json.tmp");
    if let Err(e) = std::fs::write(&temp, format!("{body:#}\n")) {
        eprintln!("[daemon] could not write {}: {e}", temp.display());
        return;
    }
    restrict_to_owner(&temp);
    if let Err(e) = std::fs::rename(&temp, &path) {
        eprintln!("[daemon] could not move {} into place: {e}", path.display());
        let _ = std::fs::remove_file(&temp);
    }
}

/// Delete `daemon.json`. Called on the way out, so the next reader does not find
/// a port this process no longer holds. A crash leaves it behind, which is why
/// readers check the pid and `/health`.
pub fn remove() {
    let path = file_path();
    if let Err(e) = std::fs::remove_file(&path) {
        if e.kind() != std::io::ErrorKind::NotFound {
            eprintln!("[daemon] could not remove {}: {e}", path.display());
        }
    }
}

#[cfg(unix)]
fn restrict_to_owner(path: &std::path::Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Err(e) = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)) {
        eprintln!("[daemon] could not restrict {}: {e}", path.display());
    }
}

#[cfg(not(unix))]
fn restrict_to_owner(_path: &std::path::Path) {}

#[cfg(test)]
mod tests {
    use super::*;

    /// 32 bytes as hex, and the same for every caller within one run — a secret
    /// that changed per call would refuse the page it had just handed one to.
    #[test]
    fn the_secret_is_64_hex_characters_and_stable() {
        let first = secret();
        assert_eq!(first.len(), 64, "{first}");
        assert!(first.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(first, secret());
    }

    #[test]
    fn only_the_exact_secret_matches() {
        assert!(secret_matches(secret()));
        assert!(!secret_matches(""));
        assert!(!secret_matches(&secret()[..63]));
        assert!(!secret_matches(&format!("{}0", secret())));
        // Right length, wrong value — the constant-time compare's own case.
        let mut wrong = secret().to_string();
        wrong.replace_range(0..1, if secret().starts_with('a') { "b" } else { "a" });
        assert!(!secret_matches(&wrong));
    }

    /// Written where every client looks for it, under the identifier that tells
    /// instances apart — not a path a reader has to guess from a port number.
    #[test]
    fn the_file_sits_under_this_instances_identifier() {
        let path = file_path();
        assert_eq!(path.file_name().unwrap(), "daemon.json");
        assert_eq!(
            path.parent().unwrap().file_name().unwrap(),
            crate::app_paths::app_identifier()
        );
    }
}
