---
id: QA-226
title: "A \"To Do\" task appears in a column called \"Backlog\""
status: open
severity: minor
kind: copy
area: tasks
mode: tauri
found: 2026-11-30
---

## Use case

Create a task and find it on the board.

## Steps

1. New Task (Status defaults to To Do), Create, Back to Tasks.

## Expected

Column and status share one name.

## Actual

Form and detail page say "To Do", the board column says "Backlog". I wondered whether my status had been changed.

Principle: one concept, one word.

## Evidence

`.claude/qa/shots/QA-226-before-status-to-do.png`, `.claude/qa/shots/QA-226-before-column-backlog.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
