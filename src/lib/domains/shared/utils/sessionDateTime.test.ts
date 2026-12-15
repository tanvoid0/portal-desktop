import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDateTimePrefs } from '../state/dateTimePrefs.svelte';
import { formatRelativeTime, formatSessionDateTime, formatSessionDateTimeFull } from './index';

describe('session timestamps follow the date and time settings', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    setDateTimePrefs({ timezone: 'UTC', dateFormat: 'iso', timeFormat: '24h' });
  });

  afterEach(() => {
    vi.useRealTimers();
    setDateTimePrefs({ timezone: 'system', dateFormat: 'system', timeFormat: 'system' });
  });

  it('labels today and yesterday, then falls back to the short date and time', () => {
    expect(formatSessionDateTime('2026-12-05T08:15:00Z')).toBe('Today, 08:15');
    expect(formatSessionDateTime(new Date('2026-12-04T21:10:00Z'))).toBe('Yesterday, 21:10');
    expect(formatSessionDateTime('2026-12-01T09:00:00Z')).toBe('2026-12-01 09:00');
  });

  it('counts today in the chosen timezone', () => {
    setDateTimePrefs({ timezone: 'Asia/Tokyo', dateFormat: 'iso', timeFormat: '24h' });
    // 10:00 UTC is 19:00 on 5 December in Tokyo; 16:00 UTC on the 4th is 01:00 on the 5th there.
    expect(formatSessionDateTime('2026-12-04T16:00:00Z')).toBe('Today, 01:00');
  });

  it('returns an empty string for an invalid date', () => {
    expect(formatSessionDateTime('garbage')).toBe('');
    expect(formatSessionDateTimeFull('garbage')).toBe('');
  });

  it('builds the tooltip from the full format', () => {
    expect(formatSessionDateTimeFull('2026-12-04T21:10:05Z')).toBe(
      'Friday, 2026-12-04 21:10:05 UTC'
    );
  });

  it('shows the chosen date style once a relative time is a week old', () => {
    expect(formatRelativeTime(new Date('2026-12-02T10:00:00Z'))).toBe('3d ago');
    expect(formatRelativeTime(new Date('2026-11-01T10:00:00Z'))).toBe('2026-11-01');
  });
});
