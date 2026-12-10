//! A passive look at an agent CLI for the settings page: where it is, which version, whether
//! it is signed in. Nothing here starts a model call, and nothing waits for a sign-in, so it
//! is safe to run as often as a page asks.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tokio::process::Command;
use ts_rs::TS;

use crate::process_ext::NoWindowExt;

/// A CLI that has not answered by now is reported as it is, not waited for.
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Default, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct BackendStatus {
    pub id: String,
    pub display_name: String,
    /// The CLI is on this machine.
    pub detected: bool,
    pub path: Option<String>,
    /// As the CLI prints it (`2.1.333`); `None` when it did not say.
    pub version: Option<String>,
    /// `None` = this CLI has no passive way to tell.
    pub signed_in: Option<bool>,
    /// How it is signed in (`claude.ai`, ...).
    pub auth_method: Option<String>,
    /// One line for the user when it is missing or signed out.
    pub hint: Option<String>,
}

impl BackendStatus {
    pub fn new(id: &str, display_name: &str) -> Self {
        Self { id: id.into(), display_name: display_name.into(), ..Self::default() }
    }
}

/// Runs `bin args` and returns what it printed on stdout, trimmed. A CLI that exits non-zero
/// still counts when it printed something (`claude auth status` does when signed out). `None`
/// when it did not start, did not answer in time, or said nothing.
pub async fn run_stdout(bin: &Path, args: &[&str]) -> Option<String> {
    // A `.cmd` / `.bat` shim (an npm install) cannot be started directly on Windows.
    let shim = bin
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    let mut cmd = if shim {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(bin);
        c
    } else {
        Command::new(bin)
    };
    cmd.args(args)
        .no_window()
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    let out = tokio::time::timeout(PROBE_TIMEOUT, cmd.output()).await.ok()?.ok()?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// The detected / path / version part, which every CLI has. `missing_hint` says how to get it.
pub async fn probe(
    id: &str,
    display_name: &str,
    bin: Option<PathBuf>,
    version_args: &[&str],
    missing_hint: &str,
) -> BackendStatus {
    let mut status = BackendStatus::new(id, display_name);
    let Some(bin) = bin else {
        status.hint = Some(missing_hint.into());
        return status;
    };
    status.detected = true;
    status.path = Some(bin.to_string_lossy().into_owned());
    status.version = run_stdout(&bin, version_args).await.as_deref().and_then(parse_version);
    status
}

/// The first thing that looks like a version in what `--version` printed: `2.1.333 (Claude
/// Code)` and `1.5.28` give `2.1.333` and `1.5.28`.
pub fn parse_version(text: &str) -> Option<String> {
    text.lines().next()?.split_whitespace().find_map(|word| {
        let word = word.trim_start_matches('v');
        let starts_with_digit = word.chars().next().is_some_and(|c| c.is_ascii_digit());
        (starts_with_digit && word.contains('.')).then(|| word.to_string())
    })
}

/// What `claude auth status` prints (JSON): whether it is signed in, and how. Both `None` when
/// the text is not the JSON object we know, so a changed format reads as "not known", never as
/// "signed out".
pub fn parse_claude_auth(text: &str) -> (Option<bool>, Option<String>) {
    let Ok(v) = serde_json::from_str::<Value>(text) else {
        return (None, None);
    };
    let signed_in = v.get("loggedIn").and_then(Value::as_bool);
    let method = v
        .get("authMethod")
        .and_then(Value::as_str)
        .filter(|m| !m.is_empty())
        .map(str::to_string);
    (signed_in, method)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_is_the_first_dotted_number_on_the_first_line() {
        assert_eq!(parse_version("2.1.333 (Claude Code)\n").as_deref(), Some("2.1.333"));
        assert_eq!(parse_version("1.5.28").as_deref(), Some("1.5.28"));
        assert_eq!(parse_version("cursor-agent v2026.12.4").as_deref(), Some("2026.12.4"));
        assert_eq!(parse_version("codex-cli 0.9.1\nsecond line 9.9.9").as_deref(), Some("0.9.1"));
        assert_eq!(parse_version("no number here"), None);
        assert_eq!(parse_version("build 7"), None, "a bare integer is not a version");
        assert_eq!(parse_version(""), None);
    }

    #[test]
    fn claude_says_whether_it_is_signed_in() {
        let on = r#"{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty"}"#;
        assert_eq!(parse_claude_auth(on), (Some(true), Some("claude.ai".into())));
        let off = r#"{"loggedIn": false}"#;
        assert_eq!(parse_claude_auth(off), (Some(false), None));
        // A format we do not know says nothing, instead of passing for "signed out".
        assert_eq!(parse_claude_auth("Not logged in"), (None, None));
        assert_eq!(parse_claude_auth(r#"{"status": "ok"}"#), (None, None));
        assert_eq!(parse_claude_auth(r#"{"loggedIn": true, "authMethod": ""}"#), (Some(true), None));
    }

    /// Runs the CLIs installed on this machine (`--version`, `claude auth status`; no model call):
    /// `cargo test --lib -- --ignored --nocapture live_status`.
    #[tokio::test]
    #[ignore = "starts the CLIs installed on this machine"]
    async fn live_status_of_the_installed_clis() {
        use crate::domains::agents::antigravity::AntigravityBackend;
        use crate::domains::agents::backend::AgentBackend;
        use crate::domains::agents::claude_code::ClaudeCodeBackend;
        use crate::domains::agents::cursor::CursorBackend;

        let all = [
            ClaudeCodeBackend.status().await,
            AntigravityBackend.status().await,
            CursorBackend.status().await,
        ];
        for s in &all {
            println!("{s:#?}");
            assert_eq!(s.detected, s.path.is_some(), "{}: detected and path agree", s.id);
            if s.detected {
                assert!(s.version.is_some(), "{}: a found CLI reports a version", s.id);
            } else {
                assert!(s.hint.is_some(), "{}: a missing CLI says how to get it", s.id);
            }
        }
        let claude = &all[0];
        if claude.detected {
            assert!(claude.signed_in.is_some(), "claude says whether it is signed in");
        }
    }

    #[tokio::test]
    async fn a_cli_that_is_not_there_has_no_version_and_a_hint() {
        let s = probe("x", "X", None, &["--version"], "Install X.").await;
        assert!(!s.detected && s.path.is_none() && s.version.is_none() && s.signed_in.is_none());
        assert_eq!(s.hint.as_deref(), Some("Install X."));
        assert!(run_stdout(Path::new("definitely-not-a-real-binary-portal"), &[]).await.is_none());
    }
}
