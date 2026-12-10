---
id: QA-227
title: "The board does not fit its three columns: Done is cut off and a finished card slides out of view silently"
status: fixed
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

<!-- qa-tester: date, mode, what was rerun, result -->
