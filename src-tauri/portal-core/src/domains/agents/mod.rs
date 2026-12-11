//! Agent-CLI integration domain — spawns a real coding-agent CLI (Claude Code,
//! Antigravity, Codex, Cursor) as a subprocess backend behind one trait, so another
//! backend is an adapter module, not a rearchitecture. See
//! `backend::AgentBackend` / `backend::RunControl`.
//!
//! This domain knows nothing about `coder`.

pub mod acp;
pub mod acp_agents;
pub mod antigravity;
pub mod attachments;
pub mod backend;
pub mod claude_code;
pub mod cli_status;
pub mod codex;
pub mod cursor;
pub mod custom_models;
pub mod entities;
pub mod events;
pub mod handoff;
pub mod process;
pub mod service;
pub mod transcripts;

pub use backend::ProviderCapabilities;
pub use events::AgentEvent;
pub use service::{capabilities_for, AgentRunService};
