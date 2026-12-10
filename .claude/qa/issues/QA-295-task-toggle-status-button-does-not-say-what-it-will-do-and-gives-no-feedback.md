---
id: QA-295
title: "Toggle Status" does not say what it will change the status to, and nothing confirms it (cycles To Do > In Progress > Completed)
status: fixing
severity: minor
kind: copy
area: tasks/[id]
mode: tauri
found: 2026-12-04
---

## Use case

Move a task forward from its detail page.

## Steps

1. Open a "To Do" task (here #664).
2. Quick Actions > "Toggle Status" (hourglass icon). Press it again.

## Expected

A label with the result ("Start", "Mark complete") or a menu of the statuses, and a short confirmation.

## Actual

- "Toggle" implies two states, but there are three or four. First press: To Do -> In Progress. Second press: In Progress -> Completed (and Completed gets a "Completed 04/12/2026" row). I could not know the outcome before pressing.
- No toast, no highlight; only the small status pill near the top changes.
- The hourglass icon suggests "waiting" rather than "advance".
- On the board the same idea is two unlabelled icons on every card (a "+" and a circle, tooltips "Create subtask" and "Toggle task status") that look alike across states.
- The reliable ways to set a status (drag to a column, right-click > Set status) are hidden; the detail page has no status picker, only the Edit form.

Principle: labels name the result of the action; every action gets feedback.

## Evidence

`.claude/qa/shots/QA-295-before-toggle-status.png` (status already changed to In Progress, no feedback shown).

## Repro

Manual, steps above.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
