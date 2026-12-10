---
id: QA-227
title: "The board does not fit its three columns: Done is cut off and a finished card slides out of view silently"
status: verified
severity: minor
kind: ux
area: tasks
mode: tauri
found: 2026-11-30
---

## Use case

Move a card to Done.

## Steps

1. Tasks, Kanban, 1280x800. Click the status icon on an In Progress card.
2. Repeat the view at 1024x600.

## Expected

Three columns fit (narrower columns or a collapsible project rail), and a move has a short confirmation with Undo.

## Actual

At 1280 the Done column shows only its heading and half of a card, no count. At 1024 Done is not visible at all and In Progress is clipped. One click on the card's icon-only status button (tooltip "Toggle task status", which does not say what it will become) moved my In Progress card into that off-screen column with no toast and no undo.

Principle: keep the destination of a move visible.

## Evidence

`.claude/qa/shots/QA-227-before-done-clipped-1280.png`, `.claude/qa/shots/QA-227-before-done-hidden-1024.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11). Result: fixed (the 1024 width scrolls sideways, as the owner call in Fix says).

Ran `QA-tasks-verify-1-board.mjs`, `QA-tasks-verify-7-board-moves.mjs`, `QA-tasks-verify-8-menu-dnd.mjs` with fixtures "QA verify A" and "QA verify B".
- 1280x800: To Do (29), In Progress (7) and Completed (9) headings all visible side by side (x 514, 770, 1026), no horizontal scroller on the page (`scrollWidth` 1280 = `innerWidth`), "50 older in Archive" under Completed.
- 1024x600: no page-level sideways scroll; the board scrolls inside its own container (560 px of content in 496 px, visible scrollbar), the Completed column is cut off. That is the documented owner call (fits from about 1090 px), not reopened.
- Moves now report back: card status button, context menu Set status > In Progress, drag-and-drop To Do > In Progress and the detail Quick Action each toast `Moved to <status> "<title>"` with an Undo button; Undo put the card back every time (checked column and button name afterwards). In Progress > Completed shows `Moved to Completed` with Undo; Completed > Cancelled shows `Moved to Archive "QA verify A" is cancelled. Find it under Archive in the project list.` with no Undo (as the Fix says, no undo out of Completed), and the card leaves the board with the counts moving (46 open / 57 archived).
- Side effect seen, filed separately as QA-384: at the new column width the project name in the card footer runs into the "+" button.

Shots: `QA-227-after-board-three-columns-1280.png`, `QA-227-after-board-1024-sideways-by-design.png`, `QA-227-after-drag-to-in-progress-toast.png`, `QA-295-after-move-toast-with-undo.png`.
Not tested: dark theme; the GitHub issues board.
