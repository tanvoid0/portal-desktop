/**
 * "Where am I" — the three questions `$lib/backend` answers about its own
 * surroundings, in a module that imports nothing but the transport.
 *
 * Kept out of `index.ts` on purpose. `index.ts` writes every failure to the app
 * log (`logForwarder`), and `logForwarder` has to know whether there is a
 * backend to write to — which would be a cycle, `index -> logForwarder ->
 * tauri -> index`. ESM happens to resolve that one through hoisting; a function
 * added here later would not be so lucky.
 *
 * ADR-0001 Part 3 §3 retires all three in step 6: `backend.kind` and
 * `host.has()` are what the UI asks then, and the no-backend stub goes with
 * `browserShim.ts` in step 5.
 */
import { isTauri } from './ipc';

/** The no-backend stub (`browserShim.ts`'s `installNoBackendStub`) sets this. */
export function hasNoBackend(): boolean {
  return typeof window !== 'undefined' && '__PORTAL_NO_BACKEND__' in window;
}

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
 * Whether there is a backend behind `invoke` at all: a real Tauri runtime (the
 * desktop window, the Android shell), or `browserShim.ts`'s full shim on a
 * paired device or the dev server. False for the no-backend stub behind "Look
 * around without data".
 *
 * `isTauri()` alone is not enough while the shim exists — it reads
 * `window.isTauri`, which Tauri's runtime injects and the shim does not — hence
 * the internals check beside it. Both go with the shim in step 5.
 *
 * This is the one definition behind `isTauriEnvironment()`.
 */
export function hasBackend(): boolean {
  if (typeof window === 'undefined') return false;
  if (hasNoBackend()) return false;
  return isTauri() || '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
}
