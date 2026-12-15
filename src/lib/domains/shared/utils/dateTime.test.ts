import { afterEach, describe, expect, it } from 'vitest';
import { setDateTimePrefs } from '../state/dateTimePrefs.svelte';
import {
  SYSTEM_DATE_TIME_PREFS,
  calendarDaysAgoWith,
  formatDate,
  formatDateTime,
  formatDateTimeFull,
  formatDateTimeFullWith,
  formatDateTimeWith,
  formatDateWith,
  formatTime,
  formatTimeWith,
  normalizeDateTimePrefs,
  type DateStyle,
  type DateTimePrefs,
  type TimeFormat,
} from './dateTime';

// Friday 4 December 2026, 21:10:05 UTC.
const AT = new Date('2026-12-04T21:10:05Z');

const prefs = (over: Partial<DateTimePrefs> = {}): DateTimePrefs => ({
  ...SYSTEM_DATE_TIME_PREFS,
  timezone: 'UTC',
  ...over,
});

const plain = (text: string) => text.replace(/\s/g, ' ');

describe('formatDateWith', () => {
  it.each<[DateStyle, string]>([
    ['iso', '2026-12-04'],
    ['dmy', '04/12/2026'],
    ['mdy', '12/04/2026'],
    ['long', 'Dec 4, 2026'],
  ])('%s style', (dateFormat, expected) => {
    expect(formatDateWith(prefs({ dateFormat }), AT)).toBe(expected);
  });

  it('system style is the computer locale default', () => {
    expect(formatDateWith(prefs({ dateFormat: 'system' }), AT)).toBe(
      AT.toLocaleDateString(undefined, { timeZone: 'UTC' })
    );
  });

  it('zero-pads day and month', () => {
    const early = new Date('2026-03-05T12:00:00Z');
    expect(formatDateWith(prefs({ dateFormat: 'iso' }), early)).toBe('2026-03-05');
    expect(formatDateWith(prefs({ dateFormat: 'mdy' }), early)).toBe('03/05/2026');
  });
});

describe('formatTimeWith', () => {
  it.each<[TimeFormat, string]>([
    ['12h', '9:10 PM'],
    ['24h', '21:10'],
  ])('%s format', (timeFormat, expected) => {
    expect(formatTimeWith(prefs({ timeFormat }), AT)).toBe(expected);
  });

  it('shows seconds on request', () => {
    expect(formatTimeWith(prefs({ timeFormat: '12h' }), AT, { seconds: true })).toBe('9:10:05 PM');
    expect(formatTimeWith(prefs({ timeFormat: '24h' }), AT, { seconds: true })).toBe('21:10:05');
  });

  it('handles midnight in both formats', () => {
    const midnight = new Date('2026-12-04T00:05:00Z');
    expect(formatTimeWith(prefs({ timeFormat: '24h' }), midnight)).toBe('00:05');
    expect(formatTimeWith(prefs({ timeFormat: '12h' }), midnight)).toBe('12:05 AM');
  });

  it('system format is the computer locale default', () => {
    expect(formatTimeWith(prefs({ timeFormat: 'system' }), AT)).toBe(
      plain(
        AT.toLocaleTimeString(undefined, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })
      )
    );
  });
});

describe('formatDateTimeWith', () => {
  it('joins ISO dates to the time with a space, the rest with a comma', () => {
    expect(formatDateTimeWith(prefs({ dateFormat: 'iso', timeFormat: '24h' }), AT)).toBe(
      '2026-12-04 21:10'
    );
    expect(formatDateTimeWith(prefs({ dateFormat: 'dmy', timeFormat: '24h' }), AT)).toBe(
      '04/12/2026, 21:10'
    );
    expect(formatDateTimeWith(prefs({ dateFormat: 'long', timeFormat: '12h' }), AT)).toBe(
      'Dec 4, 2026, 9:10 PM'
    );
  });

  it('passes the seconds option through', () => {
    expect(
      formatDateTimeWith(prefs({ dateFormat: 'iso', timeFormat: '24h' }), AT, { seconds: true })
    ).toBe('2026-12-04 21:10:05');
  });
});

describe('formatDateTimeFullWith', () => {
  it('adds the weekday, seconds and the zone name', () => {
    expect(formatDateTimeFullWith(prefs({ dateFormat: 'iso', timeFormat: '24h' }), AT)).toBe(
      'Friday, 2026-12-04 21:10:05 UTC'
    );
    expect(formatDateTimeFullWith(prefs({ dateFormat: 'long', timeFormat: '12h' }), AT)).toBe(
      'Friday, Dec 4, 2026, 9:10:05 PM UTC'
    );
  });
});

describe('timezone', () => {
  it('moves the clock and the day for a non-system zone', () => {
    const tokyo = prefs({ timezone: 'Asia/Tokyo', dateFormat: 'iso', timeFormat: '24h' });
    expect(formatDateTimeWith(tokyo, AT)).toBe('2026-12-05 06:10');

    const newYork = prefs({ timezone: 'America/New_York', dateFormat: 'iso', timeFormat: '12h' });
    expect(formatDateTimeWith(newYork, AT)).toBe('2026-12-04 4:10 PM');
  });

  it('falls back to the system zone for an id Intl does not know', () => {
    const unknown = prefs({ timezone: 'Mars/Olympus_Mons', dateFormat: 'iso', timeFormat: '24h' });
    const system = prefs({ timezone: 'system', dateFormat: 'iso', timeFormat: '24h' });
    expect(formatDateTimeWith(unknown, AT)).toBe(formatDateTimeWith(system, AT));
  });
});

describe('input types and invalid input', () => {
  it('accepts a Date, an ISO string and epoch milliseconds alike', () => {
    const p = prefs({ dateFormat: 'iso', timeFormat: '24h' });
    const expected = '2026-12-04 21:10';
    expect(formatDateTimeWith(p, AT)).toBe(expected);
    expect(formatDateTimeWith(p, '2026-12-04T21:10:05Z')).toBe(expected);
    expect(formatDateTimeWith(p, AT.getTime())).toBe(expected);
  });

  it.each<[string, Date | string | number | null | undefined]>([
    ['null', null],
    ['undefined', undefined],
    ['empty string', ''],
    ['blank string', '   '],
    ['garbage string', 'not a date'],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['Invalid Date', new Date('nope')],
  ])('returns an empty string for %s', (_label, input) => {
    const p = prefs({ dateFormat: 'iso', timeFormat: '24h' });
    expect(formatDateWith(p, input)).toBe('');
    expect(formatTimeWith(p, input)).toBe('');
    expect(formatDateTimeWith(p, input)).toBe('');
    expect(formatDateTimeFullWith(p, input)).toBe('');
    expect(calendarDaysAgoWith(p, input)).toBeNull();
  });
});

describe('calendarDaysAgoWith', () => {
  it('counts calendar days, not 24-hour spans', () => {
    const p = prefs();
    const lateEvening = new Date('2026-12-04T23:30:00Z');
    expect(calendarDaysAgoWith(p, lateEvening, new Date('2026-12-04T23:59:00Z'))).toBe(0);
    expect(calendarDaysAgoWith(p, lateEvening, new Date('2026-12-05T00:30:00Z'))).toBe(1);
    expect(calendarDaysAgoWith(p, lateEvening, new Date('2026-12-07T10:00:00Z'))).toBe(3);
    expect(calendarDaysAgoWith(p, lateEvening, new Date('2026-12-03T10:00:00Z'))).toBe(-1);
  });

  it('counts days in the chosen timezone', () => {
    const date = new Date('2026-12-04T23:30:00Z');
    const now = new Date('2026-12-05T00:30:00Z');
    expect(calendarDaysAgoWith(prefs({ timezone: 'UTC' }), date, now)).toBe(1);
    // Both instants fall on 5 December in Tokyo.
    expect(calendarDaysAgoWith(prefs({ timezone: 'Asia/Tokyo' }), date, now)).toBe(0);
  });
});

describe('normalizeDateTimePrefs', () => {
  it('maps the old default triple to system, in either date spelling', () => {
    const system = { timezone: 'system', dateFormat: 'system', timeFormat: 'system' };
    expect(
      normalizeDateTimePrefs({ timezone: 'UTC', dateFormat: '%Y-%m-%d', timeFormat: '24h' })
    ).toEqual(system);
    expect(
      normalizeDateTimePrefs({ timezone: 'UTC', dateFormat: 'YYYY-MM-DD', timeFormat: '24h' })
    ).toEqual(system);
  });

  it('drops the stored UTC and 24h defaults but keeps a real zone or 12h', () => {
    // Changed only the time format on the old build: UTC was never theirs, so it must not shift times.
    expect(
      normalizeDateTimePrefs({ timezone: 'UTC', dateFormat: '%Y-%m-%d', timeFormat: '12h' })
    ).toEqual({ timezone: 'system', dateFormat: 'system', timeFormat: '12h' });
    expect(
      normalizeDateTimePrefs({
        timezone: 'Europe/Paris',
        dateFormat: '%Y-%m-%d',
        timeFormat: '24h',
      })
    ).toEqual({ timezone: 'Europe/Paris', dateFormat: 'system', timeFormat: 'system' });
    expect(
      normalizeDateTimePrefs({
        timezone: 'Europe/Paris',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
      })
    ).toEqual({ timezone: 'Europe/Paris', dateFormat: 'system', timeFormat: '12h' });
  });

  it('treats UTC and 24h as defaults next to any free-text or missing date pattern', () => {
    const system = { timezone: 'system', dateFormat: 'system', timeFormat: 'system' };
    // Typed their own pattern in the old date field and changed nothing else.
    expect(
      normalizeDateTimePrefs({ timezone: 'UTC', dateFormat: 'DD/MM/YYYY', timeFormat: '24h' })
    ).toEqual(system);
    expect(normalizeDateTimePrefs({ timezone: 'UTC', dateFormat: '', timeFormat: '24h' })).toEqual(
      system
    );
    expect(normalizeDateTimePrefs({ timezone: 'UTC', timeFormat: '24h' })).toEqual(system);
  });

  it('keeps a real UTC choice made with the new presets', () => {
    expect(
      normalizeDateTimePrefs({ timezone: 'UTC', dateFormat: 'iso', timeFormat: '24h' })
    ).toEqual({ timezone: 'UTC', dateFormat: 'iso', timeFormat: '24h' });
  });

  it('maps unknown date formats and time formats to system', () => {
    expect(
      normalizeDateTimePrefs({
        timezone: 'Asia/Tokyo',
        dateFormat: 'DD.MM.YYYY',
        timeFormat: '36h',
      })
    ).toEqual({ timezone: 'Asia/Tokyo', dateFormat: 'system', timeFormat: 'system' });
  });

  it('falls back to system for missing or malformed values', () => {
    const system = { timezone: 'system', dateFormat: 'system', timeFormat: 'system' };
    expect(normalizeDateTimePrefs(null)).toEqual(system);
    expect(normalizeDateTimePrefs(undefined)).toEqual(system);
    expect(normalizeDateTimePrefs({})).toEqual(system);
    expect(normalizeDateTimePrefs({ timezone: 5, dateFormat: {}, timeFormat: [] })).toEqual(system);
    expect(normalizeDateTimePrefs({ timezone: '  ' })).toEqual(system);
  });

  it('is idempotent', () => {
    const once = normalizeDateTimePrefs({
      timezone: 'UTC',
      dateFormat: '%Y-%m-%d',
      timeFormat: '24h',
    });
    expect(normalizeDateTimePrefs(once)).toEqual(once);
  });
});

describe('formatters that follow the settings', () => {
  afterEach(() => setDateTimePrefs({ ...SYSTEM_DATE_TIME_PREFS }));

  it('read the live preferences', () => {
    setDateTimePrefs({ timezone: 'UTC', dateFormat: 'iso', timeFormat: '24h' });
    expect(formatDate(AT)).toBe('2026-12-04');
    expect(formatTime(AT)).toBe('21:10');
    expect(formatTime(AT, { seconds: true })).toBe('21:10:05');
    expect(formatDateTime(AT)).toBe('2026-12-04 21:10');
    expect(formatDateTimeFull(AT)).toBe('Friday, 2026-12-04 21:10:05 UTC');

    setDateTimePrefs({ timezone: 'Asia/Tokyo', dateFormat: 'long', timeFormat: '12h' });
    expect(formatDateTime(AT)).toBe('Dec 5, 2026, 6:10 AM');
  });

  it('return an empty string for invalid input', () => {
    expect(formatDate('nope')).toBe('');
    expect(formatTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTimeFull('')).toBe('');
  });
});
