/**
 * Terminal command history on the wire.
 *
 * The Rust `CommandHistoryEntry` (`terminal/commands.rs`) has no serde rename, so inside
 * `save_command_history` / `load_command_history` every entry is snake_case (`tab_id`,
 * `exit_code`). Only the command's own arguments (`tabId`, `entries`) are camelCased by
 * Tauri. Entries sent as camelCase are rejected with "missing field `tab_id`".
 */
import type { CommandHistoryEntry } from '../stores/commandHistoryStore';

export interface CommandHistoryWireEntry {
  id: string;
  tab_id: string;
  /** ISO 8601 */
  timestamp: string;
  command: string;
  output: string;
  /** Rust `Option<i32>` */
  exit_code: number | null;
  /** Rust `Option<u64>`, milliseconds */
  duration: number | null;
  intercepted: boolean | null;
}

/** Output kept per stored entry (the tail). The store rewrites a tab's whole history on every save. */
export const MAX_PERSISTED_OUTPUT = 64 * 1024;
export const PERSISTED_TRUNCATION_NOTICE = '…[earlier output truncated]\n';

function capOutput(output: string): string {
  return output.length <= MAX_PERSISTED_OUTPUT
    ? output
    : PERSISTED_TRUNCATION_NOTICE + output.slice(output.length - MAX_PERSISTED_OUTPUT);
}

/** Whole number for a Rust integer field, or `null` (serde reads `null` as `None`). */
function wholeNumber(value: number | undefined, min = -Infinity): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.trunc(value))
    : null;
}

/** The entry as `save_command_history` wants it. */
export function toCommandHistoryWire(
  entry: CommandHistoryEntry,
  tabId: string
): CommandHistoryWireEntry {
  return {
    id: entry.id,
    tab_id: tabId,
    timestamp: entry.timestamp.toISOString(),
    command: entry.command,
    output: capOutput(entry.output),
    exit_code: wholeNumber(entry.exitCode),
    duration: wholeNumber(entry.duration, 0),
    intercepted: typeof entry.intercepted === 'boolean' ? entry.intercepted : null,
  };
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** One row of `load_command_history`, or `null` when it is not a usable entry. */
export function normalizeCommandHistoryEntry(
  raw: unknown,
  tabId: string
): CommandHistoryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== 'string' || typeof row.command !== 'string') return null;

  const timestamp = new Date(typeof row.timestamp === 'string' ? row.timestamp : NaN);
  return {
    id: row.id,
    tabId,
    // A row without a readable time sorts to the bottom instead of showing "Invalid Date".
    timestamp: Number.isNaN(timestamp.getTime()) ? new Date(0) : timestamp,
    command: row.command,
    output: typeof row.output === 'string' ? row.output : '',
    exitCode: optionalNumber(row.exit_code),
    duration: optionalNumber(row.duration),
    intercepted: typeof row.intercepted === 'boolean' ? row.intercepted : undefined,
  };
}

/**
 * The result of `load_command_history`. `null`/`undefined` is an empty history (the
 * browser-mode stand-in for the backend); anything else that is not a list is a contract
 * break and throws so the caller reports it.
 */
export function normalizeCommandHistory(raw: unknown, tabId: string): CommandHistoryEntry[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new Error('load_command_history returned something other than a list');
  }
  return raw
    .map((row) => normalizeCommandHistoryEntry(row, tabId))
    .filter((entry): entry is CommandHistoryEntry => entry !== null);
}
