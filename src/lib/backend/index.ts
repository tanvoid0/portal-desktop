/**
 * The one way `src/` talks to the backend.
 *
 * ADR-0001 (`docs/architecture/adr-0001-browser-support.md`), Part 1: the UI
 * imports only `$lib/backend`, which offers `invoke` and `listen` with the
 * signatures it already used, and picks its transport once at startup. Today
 * there is one transport — Tauri IPC (`ipc.ts`). Step 5 adds HTTP beside it and
 * deletes `browserShim.ts`, which is what keeps a plain browser working for now;
 * nothing outside this folder changes when it lands.
 *
 * `portal/no-tauri-imports` is what holds the line: `@tauri-apps/*` may only be
 * imported by `ipc.ts` (the transport) and `host.ts` (native features, which
 * step 6 moves to `$lib/host`).
 *
 * Command names come from `generated/commands.ts`, written from the same
 * `inventory` registry `POST /rpc/{command}` dispatches on, so a typo or a
 * command someone deleted in Rust fails `pnpm check` instead of a call at
 * runtime.
 */
import { hasBackend, hasNoBackend, isLocalhost } from './environment';
import { emptyValueFor } from './preview';
import { ipcInvoke, ipcListen, type Event, type InvokeArgs, type UnlistenFn } from './ipc';
import { COMMANDS, type BackendCommand } from './generated/commands';
import { forwardLog } from '$lib/domains/logs/services/logForwarder';
import { getErrorMessage } from '$lib/utils/errorMessage';

export { COMMANDS, type BackendCommand };
export type { Event as BackendEvent, InvokeArgs as BackendArgs, UnlistenFn };
export { hasBackend, hasNoBackend, isLocalhost };

/**
 * Commands of the Android shell's own Rust, not of the desktop backend: they are
 * handled in `mobile/src-tauri/src/lib.rs` and are in no `#[rpc]` registry, so
 * the generated list cannot carry them. Spelled out here rather than letting
 * `invoke` take a bare string, so a typo still fails `pnpm check`.
 */
export type MobileShellCommand =
  | 'mobile_connect'
  | 'mobile_control_send'
  | 'mobile_disconnect'
  | 'mobile_discover'
  | 'mobile_pair'
  | 'mobile_status';

/** Which transport is behind `invoke`. Step 6's `$lib/host` reads this. */
export type BackendKind = 'ipc' | 'http';

/**
 * A capability set a remote caller is limited to, or `null` for this machine
 * (unrestricted — the convention Rust's `Caller::local()` already uses).
 *
 * Registered rather than imported so `$lib/backend` depends on nothing of the
 * app's: `$lib/domains/mobile/connection.svelte.ts` pushes the paired desktop's
 * `/whoami` capabilities in, and a build where nothing registers a source is
 * unrestricted, which is what the desktop window is.
 */
export type CapabilitySource = () => string[] | null;

/**
 * Tauri IPC, always, in this step: `browserShim.ts` is still what stands behind
 * `invoke` in a browser, so choosing by `isTauri()` here would cut the browser
 * off before step 5 has anything to replace the shim with. Step 5 is where this
 * becomes `isTauri() ? 'ipc' : 'http'` and the shim goes.
 */
const kind: BackendKind = 'ipc';

let capabilitySource: CapabilitySource = () => null;

export function setCapabilitySource(source: CapabilitySource): void {
  capabilitySource = source;
}

/**
 * Whether this command can be called from here.
 *
 * False when it is `#[rpc(local_only)]` and this is not the desktop window, and
 * false when a paired device's capabilities do not cover it (`cap: null` means
 * no remote caller may ever reach it — the same rule the daemon applies).
 *
 * Reads `$state` through the registered source, so a `$derived` over it in a
 * component stays reactive. Step 6 is what puts it on buttons.
 */
export function can(command: BackendCommand): boolean {
  const meta = COMMANDS[command];
  if (!meta) return false;
  if (meta.desktopOnly && kind !== 'ipc') return false;

  const caps = capabilitySource();
  if (caps === null) return true;
  return meta.cap !== null && caps.includes(meta.cap);
}

export const backend = {
  get kind(): BackendKind {
    return kind;
  },
  can,
} as const;

/**
 * Call a backend command.
 *
 * Arguments are accepted in snake_case or camelCase, as they always were. A
 * failure throws, and is recorded in the app log on the way out even when the
 * caller swallows it — `invokeClient` did that and it is the only thing it did
 * that this does not already do better.
 */
export async function invoke<T = unknown>(
  command: BackendCommand | MobileShellCommand,
  args?: InvokeArgs
): Promise<T> {
  // "Look around without data": answer the shape the page expects rather than
  // letting every list on it throw. ADR-0001 step 5 removes this (see
  // `preview.ts`) in favour of one waiting screen.
  if (hasNoBackend() && isLocalhost()) {
    return emptyValueFor<T>(command);
  }

  try {
    return await ipcInvoke<T>(command, args);
  } catch (error) {
    // `getErrorMessage` only trusts strings and Errors; a transport-level
    // rejection of anything else would otherwise read "[object ArrayBuffer]".
    const failure =
      error instanceof Error ? error : new Error(getErrorMessage(error, 'Request failed'));
    // Not for the log commands themselves: a failing write would be the next
    // thing it logs (and `logForwarder` would spend its 30-second quiet window
    // on it), and a failing read must not add lines to the log being read.
    if (command !== 'write_app_logs' && command !== 'get_app_logs') {
      forwardLog('WARN', `${command} failed: ${failure.message}`, 'ipc');
    }
    throw failure;
  }
}

/** Follow a backend event. Same signature as Tauri's `listen`. */
export function listen<T>(event: string, handler: (event: Event<T>) => void): Promise<UnlistenFn> {
  return ipcListen<T>(event, handler);
}
