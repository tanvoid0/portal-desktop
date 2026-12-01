// Mirrors `LogRecord` / `LogSnapshot` in portal-core's `utils/logger.rs`.

export type LogLevelName = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export type LogSource = 'backend' | 'frontend';

export interface LogRecord {
  /** Monotonic within one run of the app. */
  seq: number;
  /** RFC 3339, UTC. */
  ts: string;
  level: LogLevelName;
  source: LogSource;
  context?: string;
  message: string;
}

export interface LogSnapshot {
  entries: LogRecord[];
  /** Pass back as `after` to get only what is newer. */
  next: number;
  /** Lines the backend let go before they were read. */
  dropped: number;
  file: string | null;
}
