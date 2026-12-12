//! The seam a new agent CLI plugs into: implement [`AgentBackend`] (how to
//! start it) and [`RunControl`] (how to talk to it once running). Everything
//! above this — `AgentRunService`, the Tauri commands, the frontend — only
//! ever sees these two traits plus [`super::events::AgentEvent`], so adding
//! Codex or Cursor later is "write an adapter module", not a rearchitecture.

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc::UnboundedSender;
use ts_rs::TS;

use super::cli_status::BackendStatus;
use super::events::AgentEvent;

/// What a backend can run with, for the launcher's model picker. Empty when
/// the backend has no enumerable list (the CLI just takes whatever default).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct BackendModel {
    pub id: String,
    pub label: String,
}

/// One permission mode a provider offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct PermissionModeOption {
    /// Sent back verbatim to set it.
    pub id: String,
    pub label: String,
    pub hint: String,
    /// Acts without asking first, so the UI marks it.
    pub auto: bool,
}

impl PermissionModeOption {
    pub fn new(id: &str, label: &str, hint: &str, auto: bool) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
            hint: hint.into(),
            auto,
        }
    }
}

/// One reasoning-effort level a provider offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct EffortOption {
    /// Sent back verbatim to set it.
    pub id: String,
    pub label: String,
}

/// What a provider really offers. The UI shows a control only where this says so, and
/// never branches on the provider's name.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub struct ProviderCapabilities {
    pub agent_modes: bool,
    /// Default first, switchable mid-thread; empty = the provider gives no choice.
    pub permission_modes: Vec<PermissionModeOption>,
    /// The model can change after the thread has started.
    pub model_switch: bool,
    /// Lowest first, switchable mid-thread, beside the provider's own default; empty = no choice.
    pub efforts: Vec<EffortOption>,
    pub queue: bool,
    /// A message sent while a turn runs joins that turn instead of waiting behind it.
    pub steer: bool,
    /// A message can carry files: the composer attaches them and the prompt names their paths.
    pub attachments: bool,
    pub context_usage: bool,
    pub cost: bool,
    pub agent_changes: bool,
    pub edit_rerun: bool,
    pub retry: bool,
    pub sub_agents: bool,
    pub timeline: bool,
    pub end_run: bool,
    pub remember_rule: bool,
}

impl ProviderCapabilities {
    /// What every agent CLI has; an adapter adds the rest.
    pub fn cli() -> Self {
        Self {
            queue: true,
            cost: true,
            timeline: true,
            end_run: true,
            ..Self::default()
        }
    }

    pub fn offers_mode(&self, mode: &str) -> bool {
        self.permission_modes.iter().any(|m| m.id == mode)
    }

    pub fn offers_effort(&self, effort: &str) -> bool {
        self.efforts.iter().any(|e| e.id == effort)
    }
}

/// A model id lands on the CLI's command line (`cmd /C` on Windows), so it may hold
/// nothing a shell reads.
pub fn check_model(id: &str) -> Result<(), String> {
    let ok = |c: char| c.is_ascii_alphanumeric() || "._:-/@[]".contains(c);
    if id.starts_with('-') || !id.chars().all(ok) {
        return Err(format!("'{id}' is not a model id"));
    }
    Ok(())
}

/// Inputs for starting one run.
#[derive(Debug, Clone, Default)]
pub struct StartParams {
    pub cwd: String,
    pub model: Option<String>,
    pub prompt: String,
    /// Resume a prior backend session (e.g. Claude's `--resume <id>`).
    pub resume_session_id: Option<String>,
    /// The task that launched this run, if any — persisted onto the session
    /// row, never read by a backend itself.
    pub task_id: Option<String>,
    /// The CLI's own `--permission-mode` (e.g. `"manual"`, `"acceptEdits"`,
    /// `"bypassPermissions"`). Empty defaults to the backend's own default
    /// (claude-code: `"manual"`, ask everything via the hook relay).
    pub permission_mode: String,
    /// One of the backend's `ProviderCapabilities::efforts`; `None` = its default.
    pub effort: Option<String>,
    /// Pass `--setting-sources ""` so only `--settings` (the per-run hook
    /// file) and admin policy apply, isolating the run from the user's real
    /// `~/.claude/settings.json` and project `CLAUDE.md`. The agents Run
    /// launcher wants that isolation; coder does not — it needs the user's
    /// real governance loaded, same as the `claude` CLI run by hand.
    pub isolate_settings: bool,
    /// Folders outside `cwd` the run may read without asking (claude-code: `--add-dir`). The
    /// service fills it in, for a backend that takes attachments; callers leave it empty.
    pub add_dirs: Vec<String>,
}

#[async_trait]
pub trait AgentBackend: Send + Sync {
    /// Stable id used in commands/persistence, e.g. `"claude-code"`. A built-in is a literal;
    /// an agent the user registered carries its own.
    fn id(&self) -> &str;
    fn display_name(&self) -> &str;
    /// Is the backend's CLI reachable on this machine right now?
    async fn detect(&self) -> bool;
    /// A passive look at the CLI for the settings page: version, path, signed in. It never
    /// makes a model call. The default only knows whether the CLI is there.
    async fn status(&self) -> BackendStatus {
        let mut status = BackendStatus::new(self.id(), self.display_name());
        status.detected = self.detect().await;
        status
    }
    async fn list_models(&self) -> Vec<BackendModel>;
    /// What this CLI really supports; the default is the set every CLI has.
    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities::cli()
    }
    /// The permission mode a thread last in `last` resumes in. One that is not offered (a mode
    /// only the CLI itself can enter) falls back to the CLI's default.
    fn resume_mode(&self, last: String) -> String {
        if self.capabilities().offers_mode(&last) { last } else { String::new() }
    }
    /// Start a run. Normalized events stream out on `events_tx` as they
    /// happen — the caller (the run service) owns fanning them out and
    /// buffering them; the backend only ever produces [`AgentEvent`]s.
    async fn start(
        &self,
        params: StartParams,
        events_tx: UnboundedSender<AgentEvent>,
    ) -> Result<Box<dyn RunControl>, String>;
}

/// Live handle on one running backend process.
#[async_trait]
pub trait RunControl: Send + Sync {
    async fn send_user(&self, text: String) -> Result<(), String>;
    /// Resolve a `PermissionRequest` event this run emitted.
    async fn decide_permission(&self, request_id: String, allow: bool) -> Result<(), String>;
    /// Abort the in-flight turn without ending the session.
    async fn interrupt(&self) -> Result<(), String>;
    /// End the run outright.
    async fn kill(&self) -> Result<(), String>;
    /// Switch a live run's permission mode; only asked for a mode `capabilities` lists.
    async fn set_permission_mode(&self, _mode: &str) -> Result<(), String> {
        Err("this provider can't switch its permission mode mid-thread".into())
    }
    /// Switch a live run's model (`None` = the provider's default), from the next turn on.
    async fn set_model(&self, _model: Option<&str>) -> Result<(), String> {
        Err("this provider can't switch its model mid-thread".into())
    }
    /// Switch a live run's effort (`None` = the provider's default), from the next turn on;
    /// only asked for a level `capabilities` lists.
    async fn set_effort(&self, _effort: Option<&str>) -> Result<(), String> {
        Err("this provider can't switch its effort mid-thread".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_ids_hold_nothing_a_shell_reads() {
        for ok in ["opus", "claude-opus-5-5[1m]", "us.anthropic.claude-x-v1:0", "a/b@c"] {
            assert!(check_model(ok).is_ok(), "{ok}");
        }
        for bad in ["x&calc", "a b", "--settings", "x|y", "%PATH%", "x\"y"] {
            assert!(check_model(bad).is_err(), "{bad}");
        }
    }
}
