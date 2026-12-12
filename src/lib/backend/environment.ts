/**
 * "Where am I" — what `$lib/backend` answers about its own surroundings, in a
 * module that imports nothing but the transport.
 *
 * Kept out of `index.ts` on purpose. `index.ts` writes every failure to the app
 * log (`logForwarder`), and `logForwarder` has to know whether there is a
 * backend to write to — which would be a cycle, `index -> logForwarder ->
 * tauri -> index`. ESM happens to resolve that one through hoisting; a function
 * added here later would not be so lucky.
 *
 * ADR-0001 Part 3 §3 retires both in step 6: `backend.kind` and `host.has()`
 * are what the UI asks then.
 */
import { isTauri } from './ipc';

/** Whether this page is served from this machine. */
export function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  const hostname = window.location.hostname;
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

/**
 * Whether there is a Tauri runtime behind `invoke` — the desktop window or the
 * Android shell. False in a browser, where the HTTP transport (`http.ts`) is
 * what answers; that it can reach a backend at all is
 * `mobileConnection.connected`, not this.
 *
 * Tauri's own public check is the whole of it now that `browserShim.ts` is gone
 * (ADR-0001 step 5): nothing fakes `window.__TAURI_INTERNALS__` any more, so
 * there are no internals to look for beside it.
 *
 * This is the one definition behind `isTauriEnvironment()`.
 */
export function hasBackend(): boolean {
  if (typeof window === 'undefined') return false;
  return isTauri();
}
