import { describe, expect, it } from 'vitest';
import type { AppSettings } from '../types';
import { defaultSettings, mergeSettings } from './mergeSettings';

/** Settings as an older build stored them: the date and time fields held free text. */
function stored(over: Record<string, unknown>): AppSettings {
  return { ...defaultSettings, ...over } as unknown as AppSettings;
}

describe('mergeSettings date and time', () => {
  it('defaults every field to system so nothing shifts', () => {
    expect(defaultSettings.timezone).toBe('system');
    expect(defaultSettings.dateFormat).toBe('system');
    expect(defaultSettings.timeFormat).toBe('system');
    expect(mergeSettings(null)).toBe(defaultSettings);
  });

  it('reads the old default triple as system', () => {
    const merged = mergeSettings(
      stored({ timezone: 'UTC', dateFormat: '%Y-%m-%d', timeFormat: '24h' })
    );
    expect([merged.timezone, merged.dateFormat, merged.timeFormat]).toEqual([
      'system',
      'system',
      'system',
    ]);
  });

  it('keeps a stored timezone and time format and drops an unknown date format', () => {
    const merged = mergeSettings(
      stored({ timezone: 'Europe/Paris', dateFormat: 'DD/MM/YYYY', timeFormat: '12h' })
    );
    expect([merged.timezone, merged.dateFormat, merged.timeFormat]).toEqual([
      'Europe/Paris',
      'system',
      '12h',
    ]);
  });

  it('keeps preset choices as they are', () => {
    const merged = mergeSettings(
      stored({ timezone: 'UTC', dateFormat: 'long', timeFormat: '24h' })
    );
    expect([merged.timezone, merged.dateFormat, merged.timeFormat]).toEqual(['UTC', 'long', '24h']);
  });
});
