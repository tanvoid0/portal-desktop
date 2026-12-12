/**
 * Sends what happens in the webview to the app log (`write_app_logs`), so the
 * Logs page, the log file and the MCP `logs` tool see frontend errors next to
 * backend ones. Release builds have no devtools: this is the only record.
 *
 * Imports nothing of the app's own but the environment check (itself import-free),
 * so the shared logger can sit on top of it.
 *
 * `$lib/backend` is loaded when a batch is sent, not at the top: the client
 * records every failed call here, so a static import would be a cycle.
 */
import { isTauriEnvironment } from '$lib/utils/tauri';
import type { LogLevelName } from '../types';

interface PendingLog {
  level: LogLevelName;
  context?: string;
  message: string;
}

const FLUSH_MS = 500;
const BATCH = 200;
const MAX_PENDING = 500;
/** A refused or failing write is not retried for this long (a paired phone is always refused). */
const QUIET_MS = 30_000;

let pending: PendingLog[] = [];
let scheduled = false;
let quietUntil = 0;
let printing = false;
let installed = false;

/** Any thrown or logged value as one readable string, stack included. */
export function describe(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) {
    const head = `${value.name}: ${value.message}`;
    if (!value.stack) return head;
    return value.stack.startsWith(head) ? value.stack : `${head}\n${value.stack}`;
  }
  try {
    return (
      JSON.stringify(value, (_key, v) => (v instanceof Error ? describe(v) : v)) ?? String(value)
    );
  } catch {
    return String(value);
  }
}

/**
 * Console arguments as they read on screen. Styled warnings (Svelte's, among
 * others) carry `%c` markers, their CSS, and zero-width spaces inside paths that
 * would stop a search from matching.
 */
export function consoleText(args: unknown[]): string {
  const [first, ...rest] = args;
  const styled = typeof first === 'string' && first.includes('%c');
  const shown = styled
    ? [first.replaceAll('%c', ''), ...rest.slice(first.split('%c').length - 1)]
    : args;
  return shown.map(describe).join(' ').replaceAll('​', '');
}

export function forwardLog(level: LogLevelName, message: string, context?: string): void {
  if (!isTauriEnvironment() || Date.now() < quietUntil) return;
  pending.push({ level, context, message });
  if (pending.length > MAX_PENDING) pending.shift();
  schedule();
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  setTimeout(flush, FLUSH_MS);
}

async function flush(): Promise<void> {
  scheduled = false;
  const entries = pending.splice(0, BATCH);
  if (!entries.length) return;
  try {
    const { invoke } = await import('$lib/backend');
    await invoke('write_app_logs', { entries });
  } catch {
    // Deliberately silent: logging this failure would feed itself.
    quietUntil = Date.now() + QUIET_MS;
    pending = [];
    return;
  }
  if (pending.length) schedule();
}

/** Run a console call without it being captured a second time. */
export function quietly(print: () => void): void {
  printing = true;
  try {
    print();
  } finally {
    printing = false;
  }
}

/** Capture `console.error` / `console.warn`, uncaught errors and unhandled rejections. */
export function installLogCapture(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  for (const [method, level] of [
    ['error', 'ERROR'],
    ['warn', 'WARN'],
  ] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      if (!printing) forwardLog(level, consoleText(args), 'console');
    };
  }

  window.addEventListener('error', (e) => {
    const message = e.error ? describe(e.error) : `${e.message} (${e.filename}:${e.lineno})`;
    forwardLog('ERROR', message, 'uncaught');
  });
  window.addEventListener('unhandledrejection', (e) => {
    forwardLog('ERROR', describe(e.reason), 'unhandled');
  });
}
