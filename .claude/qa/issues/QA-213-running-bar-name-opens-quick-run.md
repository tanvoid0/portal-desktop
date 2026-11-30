---
id: QA-213
title: "Clicking the running command in the top bar opens Automation > Quick Run, which shows nothing about it"
status: open
severity: major
kind: ux
area: shell (running bar)
mode: tauri
found: 2026-11-30
---

## Use case

See the output of the thing that is running.

## Steps

1. Start `npm run dev` from a project.
2. Click the blue "npm run dev" in the bar.

## Expected

The run details with live output for that command.

## Actual

Lands on Automation > Quick Run ("Pick any folder, queue blocks, and run"): empty queue, no mention of the running command, no output. The bar also reads "0% - action" with a bar that stayed at 0%, which means nothing for a server.

Principle: a link goes to the thing it names.

## Evidence

`.claude/qa/shots/QA-213-before-running-bar.png`, `.claude/qa/shots/QA-213-before-bar-opens-quick-run.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
