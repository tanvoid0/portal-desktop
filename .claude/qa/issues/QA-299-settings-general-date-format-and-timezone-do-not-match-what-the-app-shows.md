---
id: QA-299
title: Settings > General shows Timezone "UTC" and Date Format "%Y-%m-%d", but the app shows 04/12/2026 and local times
status: verified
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

**Verdict: verified** (Disk could not be checked: no dated data and I did not run a cleanup)

Date: 2026-12-16. Mode: browser on http://localhost:1420 (real dev daemon behind vite). Playwright + Edge, 1280x800. Machine: `Intl` zone Asia/Shanghai (UTC+8), locale en-GB. Scripts: scratchpad t299set.mjs (sets pickers, Saves), t299sweep.mjs (visits screens, prints date strings), t299reset.mjs.

#### Settings before and after
- Start: stored `timezone "UTC", date_format "%Y-%m-%d", time_format "24h"` (the old defaults), General showed the new pickers already reading "System (Asia/Shanghai)", "Same as this computer (04/12/2026)", "Same as this computer (21:10)" (old values read as unset, as the fix notes say).
- End: picked System / Same as this computer / Same as this computer and clicked Save: toast "Settings saved successfully", stored value is now `{"timezone":"system","date_format":"system","time_format":"system"}`, and after a reload the pickers read the same. Reset done as asked.

#### Pickers and Preview
General > Appearance has Timezone (420 options: "System (Asia/Shanghai)", "UTC", then IANA ids written with spaces, e.g. "America/New York"), "Date style" (Same as this computer (04/12/2026) / Year-month-day (2026-12-04) / Day/month/year (04/12/2026) / Month/day/year (12/04/2026) / Month name (Dec 4, 2026)) and "Time format" (Same as this computer (21:10) / 12-hour (9:10 PM) / 24-hour (21:10)), and a line "Preview: <now>". The Preview changes as soon as a picker changes, before Save.

#### States tested and what each screen showed (all matched the Preview and converted correctly: now = 02:xx Dec 16 in Shanghai = 18:xx Dec 15 UTC = 13:xx Dec 15 New York)
| state | Preview | Action Runs | Task page (due set to 2026-12-24T09:30Z, created now) | Tasks Archive | Logs line | Terminal History row | Learning |
| --- | --- | --- | --- | --- | --- | --- | --- |
| System / system / system | `16/12/2026, 2:18` | `16/12/2026, 2:14:33`, `15/12/2026, 19:59:25` | `24/12/2026`, `16/12/2026` | `16/12/2026` | `2:19:31.691` | `2:31:00` | `15/12/2026, 19:46` |
| America/New York, Year-month-day, 12-hour | `2026-12-15 1:21 PM` | `2026-12-15 1:14:33 PM`, `2026-12-15 6:59:25 AM` | `2026-12-24`, `2026-12-15` | `2026-12-15` | `1:23:05.174 PM` | `1:25:35 PM` | `2026-12-15 6:46 AM` |
| UTC, Month name, 24-hour | `Dec 15, 2026, 18:27` | `Dec 15, 2026, 18:14:33` | `Dec 24, 2026`, `Dec 15, 2026` | `Dec 15, 2026` | (same 24h style, checked in shot) | n/a (not rerun) | `Dec 15, 2026, 11:46` |

Screens that follow the settings: Action Runs (list and detail "Started ..."), task detail, Tasks > Archive (date column fits at `w-24` even for "Dec 15, 2026"), terminal History row time, Logs line time, Settings > Learning. The third style the issue found on Learning ("Dec 4, 08:55 PM") and the Archive "Dec 4" are gone.

#### Not tested
- Disk utility: Overview/History tabs hold no dated data on this dev copy ("No cleanups yet", "No actions recorded yet"), and a real cleanup would move files, so I did not make any. A scan of my own fixture folder (0 proposals) added no dates either.
- Devices, Notifications, Documents: empty or stuck ("Loading devices..." for 3.5 s) with no rows to read.
- Failed Save not reverting the picked style (coder's known residual) and date-only strings in zones west of UTC: not exercised.

#### Notes (not filed)
- Hour padding differs by mode: System shows `2:11:29` / `2:18` (no leading zero, en-GB machine), explicit "24-hour" shows `06:44` / `11:46`. Same clock, two looks; minor.
- Settings save toast is shown ("Settings saved successfully"), so the earlier "no feedback" concern does not apply.

Screenshots (`D:\projects\portal-desktop\.claude\qa\shots\`): `QA-299-after-settings-general-system.png`, `QA-299-after-settings-general-custom-before-save.png`, `QA-299-after-settings-save-feedback.png`, `QA-299-after-tasks-archive-system.png`, `QA-299-after-tasks-archive-custom.png`, `QA-299-after-tasks-archive-utc-long.png`, `QA-299-after-logs-system.png`, `QA-299-after-logs-custom.png`, `QA-299-after-terminal-history-custom.png` (history empty in that shot: the History panel is per tab, see QA-310 shots for the populated rail).
