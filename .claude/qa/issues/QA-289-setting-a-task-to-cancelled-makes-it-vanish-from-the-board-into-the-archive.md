---
id: QA-289
title: Setting a task to Cancelled makes it vanish from the board and list (it is silently filed under Archive); the Cancelled filter shows nothing
status: open
severity: major
kind: ux
area: tasks
mode: tauri
found: 2026-12-04
---

## Use case

Mark a task as cancelled, then later find it again or change my mind.

## Steps

1. Tasks > pick a project in the left rail (here `qa-enduser-app`, one task in "To Do").
2. Right-click the card > Set status > Cancelled.
3. Look at the board, the List view, the search box, and Filters > Status > Cancelled > Apply Filters.

## Expected

Either a visible "Cancelled" column/section, or a message such as "Moved to Archive" with an Undo. The Cancelled status filter should show cancelled tasks.

## Actual

- The card disappears at once. No toast, no undo. The board still has only To Do / In Progress / Completed and all three read 0.
- The List view is empty too. Searching the task title finds nothing ("To Do 0 / In Progress 0 / Completed 0").
- Filters > Status offers "Cancelled" (so the app knows the status) but applying it shows 0 cards everywhere.
- The rail count for the project drops to 0 and the "Archive" count goes 52 -> 53. Only by opening Archive did I find the task, grouped under "December 2026 (1)" with a red "Cancelled" badge and a Restore button.
- Restore sent it back to "To Do" (not where it was).

A first-time user would conclude the task was deleted. Nothing connects "Cancelled" with "Archive".

Principle: visibility of system status; never remove an object from view without saying where it went (undo/recovery).

## Evidence

`.claude/qa/shots/QA-289-before-cancelled-task-vanishes.png` (filter Cancelled = empty board), `.claude/qa/shots/sweep-tasks-archive-view.png` (the task, found under Archive), `.claude/qa/shots/sweep-tasks-board-after-cancelled.png`.

## Repro

Manual, steps above. Fixture task #664 "QA Enduser: check the dev server prints a URL" (QA fixture, restored from Archive during the test).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
