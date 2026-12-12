//! Desktop side of the vault gate: `VaultSession::require_key` calls
//! `prompt()` when a command needs the key and the vault is locked. We emit
//! `vault://unlock-requested`; the frontend shows the (cancellable) unlock
//! dialog and answers through `vault_unlock_settled`. Concurrent callers share
//! one prompt.

use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;
use std::time::Duration;

use portal_core::domains::credentials::services::VaultPrompter;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

use crate::log_warn;

/// Nobody answered (window closed, frontend hung): fail as locked.
const PROMPT_TIMEOUT: Duration = Duration::from_secs(120);

/// Whether a window is on screen to show the unlock dialog in.
///
/// Every vault command is `local_only`, so the only client that can ever answer
/// `vault://unlock-requested` is this app's own webview: a browser on the daemon
/// is told `desktop_only`, and so is a paired phone. "Is anyone listening" is
/// therefore exactly "is a window visible", and the daemon's own event
/// subscribers do not come into it.
///
/// Tauri creates the config's windows before the setup hook runs, so this is
/// true from the first line of startup in an ordinary run. It is false for the
/// headless backend (`pnpm dev:web`, no window at all) and for a window that
/// was started hidden or hidden since — nobody could see the dialog either way.
fn can_show_dialog(app: &AppHandle) -> bool {
    app.webview_windows()
        .values()
        .any(|w| w.is_visible().unwrap_or(false))
}

pub struct TauriVaultPrompter {
    app: AppHandle,
    waiters: Mutex<Vec<oneshot::Sender<bool>>>,
}

impl TauriVaultPrompter {
    pub fn new(app: AppHandle) -> Self {
        Self { app, waiters: Mutex::new(Vec::new()) }
    }

    /// Frontend's answer: `true` = unlocked, `false` = dismissed.
    pub fn settle(&self, ok: bool) {
        let waiters = std::mem::take(&mut *self.waiters.lock().unwrap());
        for w in waiters {
            let _ = w.send(ok);
        }
    }
}

impl VaultPrompter for TauriVaultPrompter {
    fn prompt(&self) -> Pin<Box<dyn Future<Output = bool> + Send>> {
        // No window, no dialog: waiting out PROMPT_TIMEOUT would hang the caller
        // two minutes and then fail in exactly this way. `false` becomes
        // `CredentialError::VaultLocked` ("Vault is locked") in
        // `VaultSession::require_key`, which every caller already handles.
        if !can_show_dialog(&self.app) {
            log_warn!(
                "Vault",
                "Vault is locked and no window can show the unlock dialog — failing the call at once"
            );
            return Box::pin(async { false });
        }
        let (tx, rx) = oneshot::channel();
        {
            let mut waiters = self.waiters.lock().unwrap();
            waiters.retain(|w| !w.is_closed()); // drop callers that timed out
            waiters.push(tx);
        }
        // Every call, not just the first: a single lost event would stall all callers.
        // The frontend merges repeats into one dialog (`ensureUnlocked`).
        let _ = self.app.emit("vault://unlock-requested", ());
        Box::pin(async move {
            matches!(tokio::time::timeout(PROMPT_TIMEOUT, rx).await, Ok(Ok(true)))
        })
    }
}
