/**
 * Date and time formatting that follows Settings > General (timezone, date style, time format).
 *
 * Use `formatDate`, `formatTime`, `formatDateTime` (short) and `formatDateTimeFull` (tooltips)
 * instead of `toLocale*String`. They read the live preferences from `dateTimePrefs`, so a template
 * that calls them re-renders when the user changes a setting. The `*With` variants take the
 * preferences as an argument and touch no state; tests and the Settings preview use those.
 *
 * Every function accepts a Date, an ISO string or epoch milliseconds, and returns '' for anything
 * that is not a valid date, so the caller picks its own placeholder.
 */

import { dateTimePrefs } from '../state/dateTimePrefs.svelte';

export const DATE_STYLES = ['system', 'iso', 'dmy', 'mdy', 'long'] as const;
/** `system` follows the computer's locale; the rest are fixed: 2026-12-04, 04/12/2026, 12/04/2026, Dec 4, 2026. */
export type DateStyle = (typeof DATE_STYLES)[number];

export const TIME_FORMATS = ['system', '12h', '24h'] as const;
export type TimeFormat = (typeof TIME_FORMATS)[number];

export interface DateTimePrefs {
  /** `system` (this computer's zone) or an IANA id such as `Europe/Paris`. */
  timezone: string;
  dateFormat: DateStyle;
  timeFormat: TimeFormat;
}

export const SYSTEM_DATE_TIME_PREFS: Readonly<DateTimePrefs> = {
  timezone: 'system',
  dateFormat: 'system',
  timeFormat: 'system',
};

export type DateInput = Date | string | number | null | undefined;

export interface TimeOptions {
  /** Show seconds (run logs, history). Off by default. */
  seconds?: boolean;
}

// -- Reading stored settings ---------------------------------------------------------------------

/**
 * Settings written before these preferences did anything hold a free-text date pattern
 * (`%Y-%m-%d` by default, or whatever the user typed, such as `DD/MM/YYYY`, or nothing). The new
 * pickers only ever write one of `DATE_STYLES`, so any other value means the old build wrote
 * the settings, and next to it `UTC` and `24h` are the stored defaults, not choices: they were
 * never applied, and honouring them now would shift every timestamp for people who never picked
 * them. Any other timezone or `12h` is kept. An unknown date format becomes `system`.
 */
export function normalizeDateTimePrefs(
  raw: { timezone?: unknown; dateFormat?: unknown; timeFormat?: unknown } | null | undefined
): DateTimePrefs {
  const timezone =
    typeof raw?.timezone === 'string' && raw.timezone.trim() ? raw.timezone.trim() : 'system';
  const dateFormat = raw?.dateFormat;
  const timeFormat = raw?.timeFormat;

  const legacy = !DATE_STYLES.some((style) => style === dateFormat);

  return {
    timezone: legacy && timezone === 'UTC' ? 'system' : timezone,
    dateFormat: DATE_STYLES.find((style) => style === dateFormat) ?? 'system',
    timeFormat:
      legacy && timeFormat === '24h'
        ? 'system'
        : (TIME_FORMATS.find((format) => format === timeFormat) ?? 'system'),
  };
}

/** The zone this computer is in, for "System (Asia/Saigon)" labels. */
export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

// -- Internals -----------------------------------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Intl formatters are slow to build and lists format hundreds of dates, so each is built once. */
function formatter(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, found);
  }
  return found;
}

const zoneChecks = new Map<string, boolean>();

/** `undefined` means this computer's zone: `system`, empty, or an id Intl does not know. */
function resolveZone(timezone: string): string | undefined {
  if (!timezone || timezone === 'system') return undefined;
  let known = zoneChecks.get(timezone);
  if (known === undefined) {
    try {
      formatter('en-US', { timeZone: timezone });
      known = true;
    } catch {
      known = false;
    }
    zoneChecks.set(timezone, known);
  }
  return known ? timezone : undefined;
}

/** Narrow and no-break spaces (the "PM" gap in newer ICU) become a plain space. */
function tidy(text: string): string {
  return text.replace(/\s/g, ' ');
}

/** Fixed styles use US English month and weekday names; `system` follows the computer's locale. */
function dateLocale(prefs: DateTimePrefs): string | undefined {
  return prefs.dateFormat === 'system' ? undefined : 'en-US';
}

function timeLocale(prefs: DateTimePrefs): string | undefined {
  return prefs.timeFormat === 'system' ? undefined : 'en-US';
}

function ymd(date: Date, zone: string | undefined): { y: string; m: string; d: string } {
  const parts = formatter('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { y: pick('year'), m: pick('month'), d: pick('day') };
}

/** `2026-12-04, 21:10` reads badly as `2026-12-04 21:10`, so ISO dates get a space, not a comma. */
function joiner(prefs: DateTimePrefs): string {
  return prefs.dateFormat === 'iso' ? ' ' : ', ';
}

// -- Pure variants -------------------------------------------------------------------------------

/** Date only: `2026-12-04`, `04/12/2026`, `12/04/2026`, `Dec 4, 2026`, or the computer's own style. */
export function formatDateWith(prefs: DateTimePrefs, input: DateInput): string {
  const date = toDate(input);
  if (!date) return '';
  const zone = resolveZone(prefs.timezone);
  switch (prefs.dateFormat) {
    case 'iso': {
      const { y, m, d } = ymd(date, zone);
      return `${y}-${m}-${d}`;
    }
    case 'dmy': {
      const { y, m, d } = ymd(date, zone);
      return `${d}/${m}/${y}`;
    }
    case 'mdy': {
      const { y, m, d } = ymd(date, zone);
      return `${m}/${d}/${y}`;
    }
    case 'long':
      return formatter('en-US', {
        timeZone: zone,
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(date);
    default:
      return tidy(
        formatter(undefined, {
          timeZone: zone,
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
        }).format(date)
      );
  }
}

/** Time only: `9:10 PM`, `21:10`, or the computer's own style. */
export function formatTimeWith(
  prefs: DateTimePrefs,
  input: DateInput,
  options: TimeOptions = {}
): string {
  const date = toDate(input);
  if (!date) return '';
  const zone = resolveZone(prefs.timezone);
  const second = options.seconds ? ({ second: '2-digit' } as const) : {};
  switch (prefs.timeFormat) {
    case '12h':
      return tidy(
        formatter('en-US', {
          timeZone: zone,
          hour: 'numeric',
          minute: '2-digit',
          ...second,
          hour12: true,
        }).format(date)
      );
    case '24h':
      return formatter('en-US', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
        ...second,
        hourCycle: 'h23',
      }).format(date);
    default:
      return tidy(
        formatter(undefined, {
          timeZone: zone,
          hour: 'numeric',
          minute: '2-digit',
          ...second,
        }).format(date)
      );
  }
}

/** Short date and time for lists and rows: `04/12/2026, 21:10`. */
export function formatDateTimeWith(
  prefs: DateTimePrefs,
  input: DateInput,
  options: TimeOptions = {}
): string {
  const date = toDate(input);
  if (!date) return '';
  return `${formatDateWith(prefs, date)}${joiner(prefs)}${formatTimeWith(prefs, date, options)}`;
}

/** Weekday, date, time with seconds and zone name, for tooltips: `Friday, 2026-12-04 21:10:05 GMT+7`. */
export function formatDateTimeFullWith(prefs: DateTimePrefs, input: DateInput): string {
  const date = toDate(input);
  if (!date) return '';
  const zone = resolveZone(prefs.timezone);
  const weekday = formatter(dateLocale(prefs), { timeZone: zone, weekday: 'long' }).format(date);
  const zoneName = formatter(timeLocale(prefs), { timeZone: zone, timeZoneName: 'short' })
    .formatToParts(date)
    .find((part) => part.type === 'timeZoneName')?.value;
  const when = formatDateTimeWith(prefs, date, { seconds: true });
  return tidy(`${weekday}, ${when}${zoneName ? ` ${zoneName}` : ''}`);
}

/**
 * Whole calendar days between `input` and `now` as the user's timezone sees them: 0 is today, 1 is
 * yesterday, negative is the future. `null` for an invalid date. For "Today" / "Yesterday" labels.
 */
export function calendarDaysAgoWith(
  prefs: DateTimePrefs,
  input: DateInput,
  now: Date = new Date()
): number | null {
  const date = toDate(input);
  if (!date) return null;
  const zone = resolveZone(prefs.timezone);
  const dayNumber = (value: Date) => {
    const { y, m, d } = ymd(value, zone);
    return Date.UTC(Number(y), Number(m) - 1, Number(d)) / 86_400_000;
  };
  return Math.round(dayNumber(now) - dayNumber(date));
}

/** A Date, or `null` when the input is empty or not a real date. */
export function toDate(input: DateInput): Date | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'string' && input.trim() === '') return null;
  const date = input instanceof Date ? input : new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

// -- Follow the settings -------------------------------------------------------------------------

export function formatDate(input: DateInput): string {
  return formatDateWith(dateTimePrefs.current, input);
}

export function formatTime(input: DateInput, options?: TimeOptions): string {
  return formatTimeWith(dateTimePrefs.current, input, options);
}

export function formatDateTime(input: DateInput, options?: TimeOptions): string {
  return formatDateTimeWith(dateTimePrefs.current, input, options);
}

export function formatDateTimeFull(input: DateInput): string {
  return formatDateTimeFullWith(dateTimePrefs.current, input);
}

export function calendarDaysAgo(input: DateInput, now?: Date): number | null {
  return calendarDaysAgoWith(dateTimePrefs.current, input, now);
}
