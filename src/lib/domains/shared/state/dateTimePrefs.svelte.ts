/**
 * The date and time preferences the app is showing right now (Settings > General).
 *
 * Reactive: a formatter in `utils/dateTime.ts` reads `dateTimePrefs.current` while it runs, so a
 * template or `$derived` that calls it re-renders when the user picks a new style. Nothing loads at
 * import; `settingsStore` calls `setDateTimePrefs` whenever the settings change.
 */

import type { DateTimePrefs } from '../utils/dateTime';

let current = $state<DateTimePrefs>({
  timezone: 'system',
  dateFormat: 'system',
  timeFormat: 'system',
});

export const dateTimePrefs = {
  get current(): DateTimePrefs {
    return current;
  },
};

/** Takes prefs that already went through `normalizeDateTimePrefs`. Unchanged prefs do nothing. */
export function setDateTimePrefs(next: DateTimePrefs): void {
  if (
    next.timezone === current.timezone &&
    next.dateFormat === current.dateFormat &&
    next.timeFormat === current.timeFormat
  ) {
    return;
  }
  current = { ...next };
}
