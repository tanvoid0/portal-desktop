---
id: QA-299
title: Settings > General shows Timezone "UTC" and Date Format "%Y-%m-%d", but the app shows 04/12/2026 and local times
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
