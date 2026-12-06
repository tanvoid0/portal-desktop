---
id: QA-289
title: Setting a task to Cancelled makes it vanish from the board and list (it is silently filed under Archive); the Cancelled filter shows nothing
status: fixed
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

Cause: cancelled tasks are archived by design (`isArchived`), and the board, list, search and status filter all read `boardTasks`, which drops archived tasks. Nothing told the user where a cancelled task went, and a Cancelled filter (or a search that only hits archived tasks, or a project with nothing but archived tasks) rendered three empty columns.

Frontend only, no Rust, no MCP impact:

- `state/taskManager.svelte.ts`: `handleSetStatus` and `handleTaskStatusToggle` (card checkbox) compare the task before and after; when the change files it under Archive (`noteIfArchived`) they show an info toast "Moved to Archive" with the task name, where to find it, and **Undo** (10 s) that puts the previous status back. Undo goes through `handleSetStatus`; the task is already archived by then, so it raises no second toast. Both handlers now report a failed update with the "Failed to update status" toast (the toggle used to fail silently).
- `stores/taskStore.ts`: `toggleTaskStatus` returns the updated task (was `void`).
- `components/TaskManager.svelte`: on the board and list views, when nothing is left on the board but the filtered set has archived tasks, show "These tasks are in Archive" with a **Show in Archive** button (keeps the project; filters stay) instead of empty columns.

Not changed: Restore in the Archive view still returns a task to To Do, not to its earlier status. Status changes made in the task detail editor or the edit form do not toast (the user is looking at the task there).

Checks: `pnpm check` 0 errors; prettier and eslint clean on the three files. Live on a throwaway instance 2 (vite from this tree, debug exe from main): `CDP_PORT=9223 node .claude/qa/scripts/QA-289.mjs`, 11 of 11 checks, fixture deleted by exact id. Shots: `QA-289-after-cancelled-task-says-archive-2.png` (toast plus Archive hint after Set status > Cancelled; the un-suffixed shot is the same state from the first run), `QA-289-after-cancelled-filter-points-at-archive.png` (Filters > Status > Cancelled).

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
