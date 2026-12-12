/**
 * The one way `src/` talks to the backend.
 *
 * ADR-0001 (`docs/architecture/adr-0001-browser-support.md`), Part 1: the UI
 * imports only `$lib/backend`, which offers `invoke` and `listen` with the
 * signatures it already used, and picks its transport once at startup: Tauri
 * IPC (`ipc.ts`) in the desktop window and the Android shell, HTTP and
 * WebSocket (`http.ts`) in a browser. A failure is a `BackendError` with the
 * same code either way (`errors.ts`).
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
import { hasBackend, isLocalhost } from './environment';
import { ipcInvoke, ipcListen, isTauri, type Event, type InvokeArgs, type UnlistenFn } from './ipc';
import { httpInvoke, httpListen, RESYNCED_EVENT } from './http';
import { asBackendError, BackendError } from './errors';
import type { BackendErrorCode } from './errors';
import { COMMANDS, type BackendCommand } from './generated/commands';
import { forwardLog } from '$lib/domains/logs/services/logForwarder';

export { COMMANDS, type BackendCommand };
export type { Event as BackendEvent, InvokeArgs as BackendArgs, UnlistenFn };
export { hasBackend, isLocalhost };
export { BackendError, isBackendError, neverArrived, VAULT_LOCKED_MESSAGE } from './errors';
export type { BackendErrorCode };

/** Emitted when a gap in events ended: everything a query holds may be stale. */
export { RESYNCED_EVENT };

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
 * The transport, chosen once with Tauri's own public check: the desktop window
 * and the Android shell have a runtime behind them, anything else is a browser
 * and goes over HTTP (ADR-0001 Part 1 §1). A build-time choice would not do —
 * one Vite server feeds the window and the browser at the same time.
 *
 * Decided on first use rather than while this module loads: `isTauri()` reads
 * `window`, which does not exist while SvelteKit prerenders, and a module that
 * calls it on import would make its absence a build failure instead of a
 * question with an answer.
 */
let chosen: BackendKind | null = null;

function kindOf(): BackendKind {
  chosen ??= typeof window !== 'undefined' && isTauri() ? 'ipc' : 'http';
  return chosen;
}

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
  if (meta.desktopOnly && kindOf() !== 'ipc') return false;

  const caps = capabilitySource();
  if (caps === null) return true;
  return meta.cap !== null && caps.includes(meta.cap);
}

export const backend = {
  get kind(): BackendKind {
    return kindOf();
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
  try {
    const kind = kindOf();
    return kind === 'ipc' ? await ipcInvoke<T>(command, args) : await httpInvoke<T>(command, args);
  } catch (error) {
    // Both transports throw the same `BackendError`, so a caller never has to
    // know which one it was. HTTP builds one already; IPC rejects with whatever
    // the command's `Err` held — a plain string, most of the time.
    const failure: BackendError = asBackendError(error, command);
    // Not for the log commands themselves: a failing write would be the next
    // thing it logs (and `logForwarder` would spend its 30-second quiet window
    // on it), and a failing read must not add lines to the log being read.
    if (command !== 'write_app_logs' && command !== 'get_app_logs') {
      forwardLog('WARN', `${command} failed (${failure.code}): ${failure.message}`, kindOf());
    }
    throw failure;
  }
}

/** Follow a backend event. Same signature as Tauri's `listen`, on either transport. */
export function listen<T>(event: string, handler: (event: Event<T>) => void): Promise<UnlistenFn> {
  return kindOf() === 'ipc' ? ipcListen<T>(event, handler) : httpListen<T>(event, handler);
}
