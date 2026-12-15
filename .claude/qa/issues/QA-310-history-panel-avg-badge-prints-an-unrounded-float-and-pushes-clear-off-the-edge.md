---
id: QA-310
title: "History panel: the Avg badge prints an unrounded float (158.66666666666666ms) that pushes Clear off the edge; row time touches the duration badge, badge text is green on blue"
status: verified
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

**Verdict: verified** (narrow rail still crushes the command text below 1024 wide; not what Expected asks)

Date: 2026-12-16. Mode: browser on http://localhost:1420 (real dev daemon, the terminal runs real PowerShell through it). Playwright + Edge. Scripts: scratchpad t310a.mjs, t310c.mjs.

#### What I ran
Opened `/terminal`, ran `Start-Sleep -Milliseconds 200`, `echo qa-310-a`, `echo qa-310-b`, `echo qa-310-c`, `Start-Sleep -Milliseconds 1500` through the input bar, opened the History panel in the right rail, and measured the header at 1280x800, 1024x600 (minimum window) and 800x600. Done twice (12-hour New York style, then system style).

#### What I saw
- Avg badge: "Avg: 441ms" and "Avg: 432ms" (two runs). Durations in rows: 537ms, 95ms, 13ms, 10ms, 1.5s. No float, no long decimals. (The original `158.66666666666666ms` shape is gone.)
- Clear: header reads "Command History | Avg: 441ms | Clear" at 1280. Panel right edge vs Clear right edge: 1280 vs 1268, 1024 vs 1012, 800 vs 788, so Clear stays inside the rail at all three widths.
- Row: command code, then a blue pill with white text ("1.5s", "10ms") (no green on blue), then the time ("1:25:35 PM" or "2:31:00") with a visible gap between pill and time at 1280 and 1024; the output preview (`qa-310-c`) is on its own line under the command.
- At 1024x600 the rail is 230 px wide: header reads "Comman... [Avg: ...] Clear" (title and badge truncated with an ellipsis) and the command text is cut to "Star...". At 800x600 (below the supported minimum) the title is "Co...", the badge "A...", the row shows "S [1.5s] :25:35 PM" so the time itself is clipped.
- Also the rail shows two headings "Command History" (section title and the panel's own header).

Screenshots (`D:\projects\portal-desktop\.claude\qa\shots\`): `QA-310-after-history-panel-custom-1280x800-2.png`, `QA-310-after-history-panel-custom-1024x600-2.png`, `QA-310-after-history-panel-custom-800x600-2.png`, `QA-310-after-history-panel-system-1280x800.png` (and -1024x600, -800x600).

#### Verdict
The four Expected points hold at 1280 and 1024: rounded average, Clear inside the rail, time separated from the pill, readable pill text. The truncated command at 1024 and the clipped time at 800 are rough but were not in Expected beyond "readable row" and the issue was polish severity; I did not reopen. If the owner wants the command legible at 1024, give the rail row a wrap (command on its own line, badge and time under it) as a new polish issue.

#### Left behind
My five commands are in this dev copy's terminal history under tab ids I cannot enumerate any more (history is per tab and the tabs lived in throwaway browser contexts). They are only my `qa-310-*` / `Start-Sleep` rows.
