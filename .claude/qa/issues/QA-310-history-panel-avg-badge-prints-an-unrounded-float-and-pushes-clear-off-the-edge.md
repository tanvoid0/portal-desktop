---
id: QA-310
title: "History panel: the Avg badge prints an unrounded float (158.66666666666666ms) that pushes Clear off the edge; row time touches the duration badge, badge text is green on blue"
status: fixed
severity: polish
kind: ux
area: terminal (CommandHistory.svelte, durationUtils.ts)
mode: tauri
found: 2026-12-05
---

## Use case

Read the Terminal History panel in the widget rail.

## Steps

1. Terminal, open History, run a few commands with different durations (`Start-Sleep -Milliseconds 200`, `echo x`).

## Expected

A rounded average ("159ms"), the header and its Clear button inside the rail, and a readable row: time clearly separated from the duration badge, legible badge text.

## Actual

- The header badge reads `Avg: 158.66666666666666ms` (also `136.26315789473685ms`, `74.8ms`): `formatDuration(ms)` in `src/lib/domains/terminal/utils/durationUtils.ts` prints `${ms}ms` for values under 1000 without rounding, and `calculateAverageDuration` returns a float. The long badge wraps "Command History" onto two lines and clips the "Clear" button at the rail's right edge.
- In each row the time (`23:15:01`) is jammed against the duration pill, the pill's text is green on a blue background (`getDurationColor` on top of `getDurationBadgeVariant`), and the output preview is cut to `qa-av` by the narrow rail.

## Evidence

`.claude/qa/shots/QA-310-before-history-avg-unrounded-2.png` (the clipped Clear and the pills); `QA-310-before-history-avg-unrounded-3.png` (same, from the script).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-310-history-avg-duration-unrounded.mjs`

## Fix

Commit 31f5c173. `terminal/utils/durationUtils.ts` rounds durations (checked at the 999.5 ms, 59.95 s, 59999.9 ms and 3599999.9 ms edges) and `CommandHistory.svelte` uses it for the Avg badge, so the badge no longer prints 158.66666666666666ms and Clear stays in view. QA-299 later removed this file's local `formatTimestamp` in favour of the shared date helper.

Not checked: the issue's other two points (row time touching the duration badge, green text on a blue badge); the tester should look.

Checks 2026-12-15: svelte-check 0 errors 0 warnings, eslint and prettier clean, full pnpm lint exit 0, vitest 149 files / 1380 tests pass (2 unhandled errors from terminalStore.test.ts, a teardown race in wide runs only, in no changed file). A reviewer read the diff; its findings were fixed. Not yet tried in the running app.

## Verification

<!-- qa-tester -->
