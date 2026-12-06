---
id: QA-289
title: Setting a task to Cancelled makes it vanish from the board and list (it is silently filed under Archive); the Cancelled filter shows nothing
status: verified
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

2026-12-06, mode tauri, throwaway instance 2 (debug exe copy from `D:/build/cargo/portal-desktop-qa317`, rpc 18422, CDP 9223; vite from `D:\projects\portal-desktop` at `main` 8f74ba69). Fixtures were tasks 662, 663 and 664 on instance 2, each deleted by exact id.

- `CDP_PORT=9223 node .claude/qa/scripts/QA-289.mjs`: 11 of 11 checks, no console errors. Context menu > Set status > Cancelled toasts "Moved to Archive" with the task name, where to find it, and Undo; Undo puts the status back to pending, the card returns, no second toast; "These tasks are in Archive" + "Show in Archive" replaces the three empty columns; the button opens the Archive view (`view=archive`) where the task is listed with its Cancelled badge; Filters > Status > Cancelled > Apply shows the same hint. Shots: `QA-289-after-cancelled-task-says-archive.png`, `QA-289-after-cancelled-filter-points-at-archive.png`.
- `CDP_PORT=9223 node .claude/qa/scripts/QA-289-verify.mjs` (new, mine, 18 of 18; a first run failed one assertion of mine, which wrongly expected "Cancelled" badges in pocket_portal's archive, whose 5 tasks are old Completed ones; fixed and rerun clean): the Kanban card checkbox cycles pending > in-progress > completed with no toast, the third press (cancelled) toasts "Moved to Archive" + Undo and shows the hint; Undo restores `completed` and the card is back without a second toast. The same in the List view (toggle: completed > cancelled toasts, hint shown). "Show in Archive" from the hint opens Archive; Restore still returns the task to To Do (unchanged, as the fix notes say). Archived-only project (pocket_portal, id 12: 0 on the board, 5 archived): the board shows "These tasks are in Archive / 5 tasks here are archived ..." and "Show in Archive" keeps the project (`/tasks?project=12&view=archive`). Normal board unchanged: All projects shows To Do / In Progress / Completed with no hint; a search with no hits still says "No matching tasks". Shots: `QA-289-after-card-checkbox-cancel-toast.png`, `QA-289-after-list-view-cancel-toast.png`, `QA-289-after-board-unchanged.png`, `QA-289-after-rail-pocket_portal-explore.png`, `QA-289-after-archived-only-project-archive-view.png`.
- Result: gone. Verified.

Side notes, not part of this issue: the card checkbox needs three presses to reach Cancelled (QA-295 covers the toggle semantics); the List view toggle has no accessible name (filed as QA-325). Not tested: the toast's 10 s auto-dismiss, dark theme and the 1024x600 window for the new empty state, the "Failed to update status" toast (no way to make an update fail on the instance), status changes in the task detail editor (the fix notes say these deliberately do not toast).

<!-- lead, 2026-12-06: the verification re-run overwrote five tracked shots that carry the coder's original names (QA-289-after-cancelled-filter-points-at-archive, QA-289-after-cancelled-task-says-archive, QA-317-after-wsl-profile-opens-wsl, QA-317-legacy-ubuntu-tab-says-why, QA-317-wsl-d-docker-desktop). The originals were restored from git; the tester's versions are saved as <name>-verify.png. Where this section cites one of those names, the -verify copy is the tester's evidence. -->
