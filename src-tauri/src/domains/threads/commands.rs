//! Read side of the thread log. All three carry `#[rpc(cap = "coder")]` (the macro
//! takes only a literal) and then require `THREAD_READ_CAP`, the one knob for who
//! may read any provider's thread transcript.

use std::sync::Arc;

use tauri::State;

use super::{capabilities_for, ThreadEventsPage, ThreadHub, ThreadSnapshot, ThreadSummary};
use portal_core::domains::agents::ProviderCapabilities;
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
