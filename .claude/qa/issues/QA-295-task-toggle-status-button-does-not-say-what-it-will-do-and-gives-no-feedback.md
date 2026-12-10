---
id: QA-295
title: "Toggle Status" does not say what it will change the status to, and nothing confirms it (cycles To Do > In Progress > Completed)
status: verified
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

Root cause: the button was named "Toggle ..." though it steps through four statuses, and nothing reported the move; the detail Quick Action did not catch a failure. Board columns were `min-w-[300px]` (three need about 932 px; a 1280 px window leaves about 750 px), so Done was cut off.

Change (commit 7409caa0):
- New `utils/taskStatus.ts` (`nextTaskStatus`, `moveToNextLabel`, `statusMoveNotice`). Names now read "Move to In Progress: <title> (currently To Do)".
- `taskActions.setTaskStatus` (`stores/taskStore.ts`) toasts "Moved to <status>" with Undo (the QA-289 Archive toast moved into it). The card icon, the context-menu Set status, drag-and-drop and the detail Quick Action all use it. The GitHub issues board keeps "Close/Reopen issue" via `TaskDisplay.toggleLabel`.
- Undo is not offered for a move out of Completed (the backend clears `completed_at` on the way out and re-stamps now on the way back in). Undo only applies while the task is still in the status the move left it in, else "Task changed since; not undone". A subtask moved to Cancelled is not announced as archived.
- Board columns are `min-w-[11rem] flex-1` (they fit from about a 1090 px window width).
Files: `taskStatus.ts`, `taskDisplay.ts`, `stores/taskStore.ts`, `taskManager.svelte.ts`, `TaskQuickActions`, `KanbanTaskCard`, `KanbanSubtaskCard`, `KanbanBoard`, `TaskList`, `src/routes/github/issues/+page.svelte`.
Re-check at 1280x800 (three columns, no sideways scroll, a move toast with Undo). At 1024x600 Done still scrolls sideways. Scripts that need a /Move to/ locator: `QA-325.mjs`, `QA-325-verify.mjs`, `QA-289-verify.mjs`, `QA-tasks-walk3.mjs`; the line in `REGRESSION-tasks-board.md` is stale.
Owner calls raised: the status cycle ends To Do > In Progress > Completed > Cancelled > To Do (the third press archives via Cancelled); below about 1090 px the board still scrolls sideways (collapsing the rail means changing the shared `ShellSidebarLayout`).
Gates before commit 7409caa0: prettier, eslint, check-shadcn-ui and vitest on its paths, whole-tree `pnpm check` 0 errors / 0 warnings, `cargo test domains::tasks::` 7 passed, clippy clean; reviewer rounds, their defects fixed. Not yet re-checked in the running app.

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11). Result: fixed.

Ran `QA-tasks-verify-7-board-moves.mjs`, `QA-tasks-verify-8-menu-dnd.mjs`, `QA-tasks-verify-13-detail-quick-action.mjs` (fixtures "QA verify A" #691, "QA verify B" #690).
- Names say the result and the current state: board card button "Move to In Progress: QA verify B (currently To Do)" (aria-label and title equal), then "Move to Completed: QA verify A (currently In Progress)" after a move; the name follows the status. Detail Quick Action reads "Move to In Progress", then "Move to Completed" after pressing.
- Feedback: every press toasts `Moved to <status> "<title>"` with an Undo button (card icon, context menu Set status > In Progress, drag-and-drop, detail Quick Action). Undo restored the previous status in all four paths (verified by column and by button / pill text).
- The reliable ways are now discoverable: the context menu lists Open, Set status (To Do, In Progress, Completed, Cancelled), Create subtask, Copy ID, Open in Coder, Run agent here, Edit, Delete.
- The cycle ends To Do > In Progress > Completed > Cancelled (owner call): the third press on a Completed card toasts `Moved to Archive "QA verify A" is cancelled. Find it under Archive in the project list.` (no Undo) and the card leaves the board. The wording is honest about it; the button name read "Move to Cancelled: ... (currently Completed)" beforehand.

Shots: `QA-295-after-move-toast-with-undo.png`, `QA-295-after-undo-back-in-todo.png`, `QA-295-after-context-menu-set-status-submenu.png`, `QA-295-after-detail-quick-action-toast.png`.
Not tested: subtask cards' status buttons, list view rows (covered by QA-325).
