//! Normalized event stream every [`super::backend::AgentBackend`] emits.
//!
//! A backend's own wire format (Claude Code's stream-json, Codex's later)
//! never leaves `claude_code.rs` / its sibling adapters — everything
//! downstream (the ring buffer, the `EventSink` fan-out, the frontend) only
//! ever sees this enum, so a second backend is "write the match arms", not a
//! UI rewrite.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// One plan limit: how much of a rolling window the account has used.
/// Exported beside `ThreadUsage`, which keeps the latest of them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../../src/lib/domains/threads/generated/")]
pub struct RateLimitWindow {
    /// The backend's name for the window (`five_hour`, `seven_day`).
    pub name: String,
    /// 0 to 1.
    pub utilization: f64,
    /// When the window resets, epoch seconds.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub resets_at: Option<i64>,
    /// The backend's word for where the window stands (`allowed`, ...).
    #[serde(default)]
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export, export_to = "../../../src/lib/domains/agents/generated/")]
pub enum AgentEvent {
    SessionStarted {
        session_id: String,
    },
    /// Incremental assistant text, for a live-typing effect.
    TextDelta {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent_tool_use_id: Option<String>,
    },
    /// Incremental extended-thinking text.
    ThinkingDelta {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent_tool_use_id: Option<String>,
    },
    /// A finished assistant/user text turn (superseded `TextDelta`s).
    Message {
        role: String,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent_tool_use_id: Option<String>,
    },
    ToolCall {
        id: String,
        name: String,
        #[ts(type = "unknown")]
        input: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent_tool_use_id: Option<String>,
    },
    ToolResult {
        tool_use_id: String,
        content: String,
        #[serde(default)]
        is_error: bool,
    },
    /// A subagent ("Task"/"Agent" tool) was dispatched.
    SubagentStarted {
        tool_use_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
    SubagentFinished {
        tool_use_id: String,
    },
    /// A tool call is waiting on a human decision via the permission-hook relay.
    PermissionRequest {
        request_id: String,
        tool_name: String,
        #[ts(type = "unknown")]
        tool_input: Value,
        #[serde(default)]
        #[ts(type = "unknown[]")]
        suggestions: Vec<Value>,
    },
    PermissionResolved {
        request_id: String,
        allowed: bool,
    },
    /// The backend's permission mode, as the backend reports it (at start, on a switch,
    /// or when it leaves plan mode by itself).
    PermissionModeChanged {
        mode: String,
    },
    /// The commands the backend takes as a message (`compact`, a skill's name, a plugin's
    /// `team:review`), as it lists them when a session starts: names only, no leading slash.
    SlashCommands {
        names: Vec<String>,
    },
    Todos {
        #[ts(type = "unknown")]
        items: Value,
    },
    Usage {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        total_cost_usd: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(type = "unknown")]
        model_usage: Option<Value>,
    },
    /// What the turn that just finished says about the thread's size, after `Usage`.
    /// Unlike `Usage`'s `modelUsage` (a total over the session), these are per turn.
    TurnStats {
        /// Tokens the model spent thinking in this turn, whether or not its text is shown.
        #[serde(default)]
        #[ts(type = "number")]
        thinking_tokens: u64,
        /// What the conversation holds right now: the input of the turn's last model call.
        #[serde(default)]
        #[ts(type = "number")]
        context_tokens: u64,
        /// The model's context window, when the backend says.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(type = "number | null")]
        context_window: Option<u64>,
    },
    /// The account's plan limits, as the backend last reported them.
    RateLimits {
        windows: Vec<RateLimitWindow>,
    },
    /// The turn finished (normally or via interrupt).
    TurnDone {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        final_text: Option<String>,
        /// The run ended in an error; the frontend uses this to skip a
        /// "finished" notification that would contradict the `Exited`
        /// failure notification that follows.
        #[serde(default)]
        is_error: bool,
    },
    /// The backend process exited; the run is over.
    Exited {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        code: Option<i32>,
    },
    /// A wire line we didn't need to normalize but don't want to drop —
    /// mainly diagnostic (`system` subtypes with no UI meaning yet).
    Raw {
        line: String,
    },
}
