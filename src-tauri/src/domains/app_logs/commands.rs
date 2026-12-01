//! The Logs page's door into `portal_core::utils::logger`.
//!
//! Neither command carries a `cap`: log lines hold paths, error text and whatever
//! a tool printed, so only this machine reads or writes them.

use portal_core::utils::logger::{self, LogLevel, LogSnapshot, LogSource};
use serde::Deserialize;

/// Most lines one `write_app_logs` call may add.
const MAX_BATCH: usize = 200;

#[derive(Debug, Deserialize)]
pub struct FrontendLog {
    level: LogLevel,
    context: Option<String>,
    message: String,
}

/// Lines at or after the `after` cursor; nothing (or 0) for everything held.
#[portal_rpc_macro::rpc]
pub async fn get_app_logs(after: Option<u64>) -> LogSnapshot {
    logger::snapshot(after.unwrap_or(0))
}

/// The webview's errors and log calls, so they reach the same log and file.
#[portal_rpc_macro::rpc]
pub async fn write_app_logs(entries: Vec<FrontendLog>) {
    for entry in entries.into_iter().take(MAX_BATCH) {
        logger::record(
            entry.level,
            LogSource::Frontend,
            entry.context.as_deref(),
            &entry.message,
        );
    }
}
