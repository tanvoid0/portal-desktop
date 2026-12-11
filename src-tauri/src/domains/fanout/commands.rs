//! Tauri command surface for the `fanout` domain.

use std::sync::Arc;

use tauri::State;

use crate::rpc::Caller;

use super::service::FanoutStart;
use super::{FanoutGroup, FanoutMemberSpec, FanoutRepoInfo, FanoutService};

// A fan-out starts agent CLI processes and makes git worktrees on disk, so it is
// `agents.exec`, the cap that guards the same processes. Reading one back shows the prompt
// that was typed, as a past run's transcript does: `agents.history`.

/// What the launcher shows about a folder before a fan-out starts there: whether it is a git
/// repository with a commit to copy, and how many uncommitted paths the copies will leave out.
#[portal_rpc_macro::rpc(cap = "agents.exec")]
pub async fn fanout_inspect_repo(
    service: State<'_, Arc<FanoutService>>,
    repo_root: String,
) -> Result<FanoutRepoInfo, String> {
    service.inspect(&repo_root).await
}

/// One prompt on 2 to 4 models, each as a thread in a git worktree of its own, all made from
/// the same commit (`base_ref`, default `HEAD`). All or nothing. `accept_edits` runs each in
/// its provider's "accept edits" mode, where it has one.
#[portal_rpc_macro::rpc(cap = "agents.exec")]
pub async fn fanout_start(
    caller: Caller,
    service: State<'_, Arc<FanoutService>>,
    repo_root: String,
    prompt: String,
    members: Vec<FanoutMemberSpec>,
    base_ref: Option<String>,
    accept_edits: Option<bool>,
) -> Result<FanoutGroup, String> {
    service
        .start(
            FanoutStart { repo_root, prompt, members, base_ref, accept_edits: accept_edits.unwrap_or(true) },
            &caller.actor(),
        )
        .await
}

/// Every fan-out that still has a copy to decide on, newest first.
#[portal_rpc_macro::rpc(cap = "agents.history")]
pub async fn fanout_list(service: State<'_, Arc<FanoutService>>) -> Result<Vec<FanoutGroup>, String> {
    service.list().await
}

#[portal_rpc_macro::rpc(cap = "agents.history")]
pub async fn fanout_get(service: State<'_, Arc<FanoutService>>, group_id: String) -> Result<FanoutGroup, String> {
    service.get(&group_id).await
}

/// Keeps one copy (its branch, worktree and thread stay; nothing is merged), and with
/// `discard_others` removes the rest. `null` once no copy is left to decide on.
#[portal_rpc_macro::rpc(cap = "agents.exec")]
pub async fn fanout_keep(
    service: State<'_, Arc<FanoutService>>,
    member_id: String,
    discard_others: Option<bool>,
) -> Result<Option<FanoutGroup>, String> {
    service.keep(&member_id, discard_others.unwrap_or(false)).await
}

/// Removes a copy's thread, worktree and branch (`member_id`), or every copy not kept
/// (`null`). `null` back once no copy is left to decide on.
#[portal_rpc_macro::rpc(cap = "agents.exec")]
pub async fn fanout_discard(
    service: State<'_, Arc<FanoutService>>,
    group_id: String,
    member_id: Option<String>,
) -> Result<Option<FanoutGroup>, String> {
    service.discard(&group_id, member_id.as_deref()).await
}
