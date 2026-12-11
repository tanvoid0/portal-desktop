//! Fan-out: one prompt sent to several models at once. Each model gets a thread of its own
//! (an agent CLI session) and a git worktree of its own, made from the same commit, so the
//! user can read the diffs side by side and keep the one they like.
//!
//! This domain holds the agent run service (the threads) and the coder's worktree helpers.
//! Neither knows about it: `agents` stays free of `coder`, and a fan-out is only a group
//! of ordinary threads that happen to share a prompt and a starting commit. It never merges
//! anything: "keep" leaves a copy's branch for the user to merge themselves.

pub mod entities;
pub mod service;
pub mod types;

#[cfg(test)]
mod tests;

pub use service::FanoutService;
pub use types::*;
