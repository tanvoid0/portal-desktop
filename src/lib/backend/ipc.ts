/**
 * The Tauri IPC transport.
 *
 * This file and `host.ts` are the only places in `src/` allowed to import
 * `@tauri-apps/*` — `portal/no-tauri-imports` fails the lint everywhere else.
 * That is the whole point of `$lib/backend`: when the HTTP transport arrives
 * (ADR-0001 step 5) it is a sibling of this file and nothing else moves, and a
 * Tauri update can only ever break these two files.
 *
 * Deliberately a thin pass-through with no behaviour of its own: the transport
 * decision, the no-backend fallback and the logging all live in `index.ts`, so
 * a second transport has only these three functions to match.
 */
import { invoke as tauriInvoke, isTauri, type InvokeArgs } from '@tauri-apps/api/core';
import { listen as tauriListen, type Event, type UnlistenFn } from '@tauri-apps/api/event';

export type { InvokeArgs, Event, UnlistenFn };

/** Tauri's own public check (`@tauri-apps/api/core`), not a guess at internals. */
export { isTauri };

export function ipcInvoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  return tauriInvoke<T>(command, args);
}

export function ipcListen<T>(
  event: string,
  handler: (event: Event<T>) => void
): Promise<UnlistenFn> {
  return tauriListen<T>(event, handler);
}
