---
id: QA-218
title: "Run details \"Command\" and \"Output\" buttons are copy buttons but read as view switches"
status: open
severity: polish
kind: copy
area: pipeline-runs, projects/[id] (History)
mode: tauri
found: 2026-11-30
---

## Use case

Find the output.

## Steps

1. Open a run. Look at the buttons next to Re-run and Run in terminal. Hover Output.

## Expected

"Copy command" and "Copy output" (the row right-click menu already uses exactly those words).

## Actual

Labels are "Command" and "Output" with a small two-pages icon and no tooltip. I expected them to show the command or the output.

Principle: label buttons with a verb.

## Evidence

`.claude/qa/shots/QA-218-before-command-output-labels.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
