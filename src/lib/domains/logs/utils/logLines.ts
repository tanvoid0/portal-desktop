import { formatTime } from '$lib/domains/shared/utils/dateTime';
import type { LogLevelName, LogRecord, LogSource } from '../types';

export interface LogFilter {
  search: string;
  /** "This level and above"; `all` keeps everything. */
  minLevel: LogLevelName | 'all';
  source: LogSource | 'all';
  context: string;
}

const RANK: Record<LogLevelName, number> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

export function filterLogs(entries: LogRecord[], filter: LogFilter): LogRecord[] {
  const needle = filter.search.trim().toLowerCase();
  const min = filter.minLevel === 'all' ? 0 : RANK[filter.minLevel];
  return entries.filter(
    (e) =>
      RANK[e.level] >= min &&
      (filter.source === 'all' || e.source === filter.source) &&
      (filter.context === 'all' || e.context === filter.context) &&
      (!needle || `${e.context ?? ''} ${e.message}`.toLowerCase().includes(needle))
  );
}

/** One line as copied or exported. */
export function formatLogLine(e: LogRecord): string {
  const origin = e.context ? `${e.source}/${e.context}` : e.source;
  return `${e.ts} ${e.level.padEnd(5)} ${origin}: ${e.message}`;
}

export interface LogMessageParts {
  text: string;
  /** The `at …` frames, when the message carries a stack. */
  stack: string | null;
  /** Any JSON object or array the text ends with, indented. */
  data: string | null;
}

export function splitMessage(message: string): LogMessageParts {
  const lines = message.split('\n');
  const frame = lines.findIndex((line) => /^\s*at\s+\S/.test(line));
  const stack = frame > 0 ? lines.slice(frame).join('\n') : null;
  const text = frame > 0 ? lines.slice(0, frame).join('\n') : message;

  // The first bracket from which the rest of the text is valid JSON.
  for (const { index } of text.matchAll(/[{[]/g)) {
    try {
      const value: unknown = JSON.parse(text.slice(index));
      if (value && typeof value === 'object') {
        return {
          text: text.slice(0, index).trimEnd(),
          stack,
          data: JSON.stringify(value, null, 2),
        };
      }
    } catch {
      // not JSON from here on
    }
  }
  return { text, stack, data: null };
}

/**
 * The time of a line as Settings > General shows it (`21:10:05.123`, or `9:10:05.123 PM`). The
 * date helper has no milliseconds, so they go in right after the seconds; a zone never changes them.
 */
export function formatClock(ts: string): string {
  const time = formatTime(ts, { seconds: true });
  if (!time) return '';
  const ms = String(new Date(ts).getUTCMilliseconds()).padStart(3, '0');
  const withMs = time.replace(/\d{2}(?!.*\d)/, (seconds) => `${seconds}.${ms}`);
  return withMs === time ? `${time}.${ms}` : withMs;
}
