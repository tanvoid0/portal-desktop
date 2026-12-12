/**
 * What is left of the old Tauri helper: two "where am I" questions with callers
 * all over the app.
 *
 * ADR-0001 Part 3 §3 retires both — `isTauriEnvironment` becomes `backend.kind`
 * plus `host.has('feature')`, and `openExternalUrl` becomes a row in the host
 * table — in step 6. Until then they live here, implemented on `$lib/backend` so
 * that nothing outside `$lib/backend` imports `@tauri-apps/*`.
 *
 * `getInvoke`/`tauriInvoke` are gone: `invoke` from `$lib/backend` is what they
 * were a lazy wrapper for, and it takes a name from the generated command list.
 */
import { hasBackend } from '$lib/backend/environment';
import { openUrl } from '$lib/backend/host';

/**
 * Whether there is a Tauri runtime behind `invoke`: the desktop window or the
 * Android shell. False in a browser, where `$lib/backend`'s HTTP transport
 * answers instead — `mobileConnection.connected` is whether that reaches a
 * backend.
 */
export function isTauriEnvironment(): boolean {
  return hasBackend();
}

/** Open a URL in the system browser (desktop) or a new tab (web). */
export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriEnvironment()) {
    await openUrl(url);
    return;
  }

  window.open(url, '_blank', 'noopener,noreferrer');
}
