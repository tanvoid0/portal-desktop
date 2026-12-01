/**
 * The webview's logger. Lines go to the app log in the backend (see
 * `domains/logs`), and to the browser console in development.
 */
import { describe, forwardLog, quietly } from '$lib/domains/logs/services/logForwarder';
import type { LogLevelName } from '$lib/domains/logs/types';

export enum LogLevel {
  DEBUG = 0,
  INFO = 1,
  WARN = 2,
  ERROR = 3,
}

/** Lines below this are dropped. */
const MIN_LEVEL = LogLevel.INFO;

const CONSOLE = {
  [LogLevel.DEBUG]: 'debug',
  [LogLevel.INFO]: 'info',
  [LogLevel.WARN]: 'warn',
  [LogLevel.ERROR]: 'error',
} as const;

/** The data argument as text: `{ error }` reads as the error itself. */
function detailOf(data: unknown): string {
  if (data === undefined || data === null) return '';
  if (typeof data === 'object' && !(data instanceof Error) && !Array.isArray(data)) {
    const entries = Object.entries(data);
    if (!entries.length) return '';
    if (entries.length === 1 && entries[0][0] === 'error') return describe(entries[0][1]);
  }
  return describe(data);
}

/** Many callers tag a line as `info('…', { context: 'x' })`: lift that into the context. */
function liftContext(data: unknown, context?: string): { data: unknown; context?: string } {
  if (context || !data || typeof data !== 'object' || !('context' in data)) {
    return { data, context };
  }
  const { context: tag, ...rest } = data;
  return typeof tag === 'string' ? { data: rest, context: tag } : { data, context };
}

function emit(level: LogLevel, message: string, input?: unknown, scope?: string): void {
  if (level < MIN_LEVEL) return;
  const { data, context } = liftContext(input, scope);
  const detail = detailOf(data);
  const text = detail ? `${message} ${detail}` : message;
  const name = LogLevel[level] as LogLevelName;
  forwardLog(name, text, context);
  if (import.meta.env.DEV) {
    const tag = context ? `[${context}]` : '';
    quietly(() => console[CONSOLE[level]](`[${name}]${tag}`, text));
  }
}

function scoped(context?: string) {
  return {
    debug: (message: string, data?: unknown) => emit(LogLevel.DEBUG, message, data, context),
    info: (message: string, data?: unknown) => emit(LogLevel.INFO, message, data, context),
    warn: (message: string, data?: unknown) => emit(LogLevel.WARN, message, data, context),
    error: (message: string, data?: unknown) => emit(LogLevel.ERROR, message, data, context),
  };
}

export const logger = {
  ...scoped(),
  createScoped: (context: string) => scoped(context),
};

export const createLogger = (context: string) => logger.createScoped(context);
