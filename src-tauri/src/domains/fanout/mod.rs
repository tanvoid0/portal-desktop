//! Tauri adapter for the `fanout` domain.
//!
//! The domain itself lives in `portal_core::domains::fanout`; this module glob re-exports it
//! and adds the `commands` module, which cannot move because `#[rpc]` expands to
//! `#[tauri::command]`.

pub use portal_core::domains::fanout::*;

pub mod commands;
pub use commands::*;
