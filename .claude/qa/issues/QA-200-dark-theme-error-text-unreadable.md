---
id: QA-200
title: Dark theme error text (text-destructive) is dark red on near-black, 1.87:1
status: open
severity: major
kind: a11y
area: app-wide (seen on projects/sync External drive)
mode: tauri
found: 2026-11-30
---

## Use case

Read why something failed, in the dark theme.

## Steps

1. Dark theme.
2. Any `text-destructive` message, e.g. External drive row "Cannot check the drive copy · …".

## Expected

Error text is at least as readable as normal text (WCAG AA 4.5:1 for small text).

## Actual

`text-destructive` computes to rgb(127,29,29) on rgb(18,18,18): contrast 1.87:1. Light theme
is 3.57:1. `text-status-error` in dark is 3.68:1. The message is the hardest thing to read on
the screen. About 114 svelte files use `text-destructive`.

Cause: `src/app.css:162` `--destructive: 0 62.8% 30.6%` is a fill colour also used as text.
Changing the token also changes destructive buttons, so check both.

## Evidence

`.claude/qa/shots/QA-200-before-dark-error-text.png` (fake drive backend, real rendering)

## Repro

`node .claude/qa/scripts/QA-200.mjs` (prints the ratios for both themes)

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
