//! Read side of the thread log. All three carry `#[rpc(cap = "coder")]` (the macro
//! takes only a literal) and then require `THREAD_READ_CAP`, the one knob for who
//! may read any provider's thread transcript.

use std::sync::Arc;

use tauri::State;

use super::{capabilities_for, ThreadEventsPage, ThreadHub, ThreadSnapshot, ThreadSummary};
use portal_core::domains::agents::ProviderCapabilities;
use portal_core::domains::coder::checkpoint::RevertResult;
use portal_core::domains::coder::git_status::GitFileChange;
use crate::rpc::{Caller, THREAD_READ_CAP};

/// What a provider (`portal`, `claude-code`, …) offers. Nothing of any thread's, so it
/// needs no transcript cap.
#[portal_rpc_macro::rpc(cap = "coder")]
pub async fn coder_capabilities(provider: String) -> Result<ProviderCapabilities, String> {
    capabilities_for(&provider).ok_or_else(|| format!("unknown provider '{provider}'"))
}

#[portal_rpc_macro::rpc(cap = "coder")]
pub async fn coder_thread_list(
    caller: Caller,
    hub: State<'_, Arc<ThreadHub>>,
) -> Result<Vec<ThreadSummary>, String> {
    caller.require(THREAD_READ_CAP)?;
    hub.list().await
}

#[portal_rpc_macro::rpc(cap = "coder")]
pub async fn coder_thread_snapshot(
    caller: Caller,
    hub: State<'_, Arc<ThreadHub>>,
    thread_id: String,
) -> Result<Option<ThreadSnapshot>, String> {
    caller.require(THREAD_READ_CAP)?;
    hub.inner().snapshot(&thread_id).await
}

/// What changed in the workspace while a turn ran. The thread's state says which turns have
/// a checkpoint.
#[portal_rpc_macro::rpc(cap = "coder")]
pub async fn coder_turn_changes(
    caller: Caller,
    hub: State<'_, Arc<ThreadHub>>,
    thread_id: String,
    turn: u32,
) -> Result<Vec<GitFileChange>, String> {
    caller.require(THREAD_READ_CAP)?;
    hub.inner().turn_changes(&thread_id, turn).await
}

/// Put back the files a turn changed. The conversation stays as it is.
#[portal_rpc_macro::rpc(cap = "coder.exec")]
pub async fn coder_revert_turn(
    caller: Caller,
    hub: State<'_, Arc<ThreadHub>>,
    thread_id: String,
    turn: u32,
) -> Result<RevertResult, String> {
    caller.require(THREAD_READ_CAP)?;
    hub.inner().revert_turn(&thread_id, turn).await
}

#[portal_rpc_macro::rpc(cap = "coder")]
pub async fn coder_thread_events_since(
    caller: Caller,
    hub: State<'_, Arc<ThreadHub>>,
    thread_id: String,
    seq: i64,
) -> Result<ThreadEventsPage, String> {
    caller.require(THREAD_READ_CAP)?;
    hub.events_since(&thread_id, seq).await
}
