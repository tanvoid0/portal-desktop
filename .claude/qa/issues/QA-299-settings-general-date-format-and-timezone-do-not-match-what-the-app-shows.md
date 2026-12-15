---
id: QA-299
title: Settings > General shows Timezone "UTC" and Date Format "%Y-%m-%d", but the app shows 04/12/2026 and local times
status: fixed
severity: minor
kind: ux
area: settings/general
mode: tauri
found: 2026-12-04
---

## Use case

Choose how dates and times look.

## Steps

1. Settings > General: read Timezone, Date Format and Time Format.
2. Open Action Runs or a task detail page and read the dates/times shown.

## Expected

Dates and times follow the settings, and the fields are understandable (a picker with a preview, not a code).

## Actual

- Settings says Timezone `UTC`, Date Format `%Y-%m-%d`, Time Format `24h`. This machine is on local time (Fri 21:10 VST, = 01:10 UTC next day). Action Runs shows "04/12/2026, 21:02:29" and task detail shows "04/12/2026": local time, day/month/year. Neither matches the settings (UTC, 2026-12-04).
- The Date Format field is a raw strftime pattern typed as text; a normal user will not know what `%Y-%m-%d` means, and there is no example/preview line.
- I did not change the settings to test whether they apply after a change; the mismatch is between the displayed defaults and what every other screen shows.
- Learning page uses a third style ("Dec 4, 08:55 PM", 12-hour) and Archive uses "Dec 4": at least four date styles in the app.

Principle: consistency and match with the real world; settings that do nothing erode trust in all settings (see QA-008, QA-009).

## Evidence

`.claude/qa/shots/QA-299-before-date-and-timezone-settings.png` (General: UTC, %Y-%m-%d), `.claude/qa/shots/sweep-action-runs-list-running.png` (04/12/2026, 21:02:29).

## Repro

Manual, steps above.

## Fix

Commits bdef5b36 (helper, settings model, pickers) and 04410792 (51 call sites). New `shared/utils/dateTime.ts` (`formatDate`, `formatTime`, `formatDateTime`, `formatDateTimeFull`, `calendarDaysAgo`, pure `*With(prefs, x)` variants) and `shared/state/dateTimePrefs.svelte.ts`, fed from `settingsStore`. Settings model: timezone `system` or an IANA id; date style `system | iso | dmy | mdy | long`; time `system | 12h | 24h`; all default to `system`, so nothing shifts. The old stored values were never applied, so next to any date pattern that is not one of the new presets (`%Y-%m-%d`, `DD/MM/YYYY`, empty) the stored `UTC` and `24h` read as unset; a real zone or `12h` is kept. General now has pickers for all three and a live "Preview" line. Rust is unchanged (the three fields are plain strings). Every date or time display in `src` now goes through the helper; left alone on purpose: number formatting, durations, relative text, `toISOString` machine formats, `mongoPane` `dateLabel` and the agent-usage chart's UTC-day bucket key.

Known residuals: a date-only string such as `2026-12-04` parses as UTC midnight, so a zone west of UTC shows the day before (the old native formatting did the same); a pick applies app-wide before Save and a failed Save does not revert it (the theme picker behaves the same); if the OS zone changes while the app is open, "system" keeps the old zone until restart; session date-times now always include the year, so they are longer in tight cards. Tester: check the sweep on Action Runs, task pages, Archive (the date column is now `w-24`), History, the Logs lines and Disk, in `system`, then after picking a zone, a style and 12h.

Checks 2026-12-15: svelte-check 0 errors 0 warnings, eslint and prettier clean, full pnpm lint exit 0, vitest 149 files / 1380 tests pass (2 unhandled errors from terminalStore.test.ts, a teardown race in wide runs only, in no changed file). A reviewer read the diff; its findings were fixed. Not yet tried in the running app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
