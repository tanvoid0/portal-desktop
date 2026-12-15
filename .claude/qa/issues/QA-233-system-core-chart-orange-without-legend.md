---
id: QA-233
title: "Per-core chart turns some bars orange with no legend, the same orange that means Memory above"
status: verified
severity: polish
kind: ux
area: system
mode: tauri
found: 2026-11-30
---

## Use case

Read the System page.

## Steps

1. System page, compare "Last 60 seconds" with "22 logical cores".

## Expected

A legend or caption ("orange = over N%"), or a colour not already used for Memory.

## Actual

Directly under a chart where orange is Memory, some core bars are orange. I first read them as memory.

Principle: one colour, one meaning.

## Evidence

`.claude/qa/shots/QA-233-before-orange-core-bars.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the per-core bars switched to amber at 75% and red at 90% (the same steps as the meters above) with no key, on a page where amber is also the Memory line.

Fix: the "N logical cores" card now carries a legend: blue "Load" (the CPU colour), amber "Busy 75%+", red "Saturated 90%+". The thresholds are now the shared `PRESSURE_WARN_PCT` / `PRESSURE_CRITICAL_PCT` in the disk utils, so the legend text, the meters and the bars cannot drift; the bar colour moved into `pressureBarClass`. Amber was kept (it is the page's pressure colour on the CPU and Memory meters and the drive bars); the legend is what tells the two meanings apart.

Files: `src/lib/domains/disk/utils.ts`, `src/lib/domains/disk/utils.test.ts` (`pressureBarClass` steps), `src/routes/system/+page.svelte`.

Checks: vitest `utils.test.ts` 10 passed; `pnpm check` 0 errors 0 warnings; eslint `--max-warnings 0` and prettier `--check` clean.

Product call left for the tester: if amber on the cores still reads as Memory with the legend present, the alternative is to recolour the Memory line instead.

Same change set as QA-232.

## Verification

2026-12-15, browser mode on the real DEV daemon. Script: `node .claude/qa/scripts/QA-232.mjs`, `QA-232-narrow.mjs`, `QA-232-dark-kbd.mjs`.

The "22 logical cores" card now has a legend: blue "Load", amber "Busy 75%+", red "Saturated 90%+". At 700px wide one core bar was amber and its colour is the legend's "Busy" dot (`QA-233-after-core-legend-700.png`); the legend sits above the bars and wraps correctly at 1024x600 (`QA-233-after-core-legend-1024.png`); dark theme legend and bars match (`QA-233-after-core-legend-dark.png`). Legend colours and bars use the same tokens (`bg-status-warning` / `bg-status-error` / `bg-primary`) and the shared 75 / 90 constants. No red bar occurred while testing (cores were all under 90%), so the red bar was not seen live.

Note: amber still also means Memory (60-second chart) and Up (Network card). With a legend on each card the reading is unambiguous, so verified; the alternative the coder mentioned (recolour Memory) is a design call, not filed.
