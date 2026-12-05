---
id: QA-226
title: "A \"To Do\" task appears in a column called \"Backlog\""
status: verified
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

Root cause: the status labels (`TASK_STATUS_OPTIONS` / `taskStatusLabel` in `tasks/types/index.ts`: To Do, In Progress, Completed, Cancelled) and the board's column titles (`DEFAULT_COLUMNS` in `tasks/state/taskUi.svelte.ts`: Backlog, In Progress, Done) were two separate hard-coded lists. The `pending` status was "To Do" everywhere except the column.

Fix: `DEFAULT_COLUMNS` titles now come from `taskStatusLabel(<status>)`, so the board, forms, detail, filters and badges share one source. Stored status values (`pending`, `in-progress`, `completed`) are untouched. Same for the Archive "Restore" toast, which said "back in Backlog" and now uses the same label. Visible result: the column "Backlog" is now "To Do", and "Done" is now "Completed" (it had the same mismatch with the "Completed" status; the Agents board already used "Completed"). The Agents board (`AGENT_COLUMNS`, Waiting / Working / Completed) is a different concept and unchanged.

Note for the tester: old scripts under `.claude/qa/scripts` locate columns by the text "Backlog" / "Done" (QA-080, QA-tasks-drag, QA-tasks-v2*); they need "To Do" / "Completed".

Files: `src/lib/domains/tasks/state/taskUi.svelte.ts`, `src/lib/domains/tasks/components/ArchiveView.svelte`.

Checks: `pnpm lint` exit 0 ("shadcn UI check passed"); svelte-check with `$lib` pointed at this worktree 0 errors (see QA-224 for why stock `pnpm check` is not meaningful in this worktree); no existing test or e2e references the old titles. Live app not run.

Worktree: D:/projects/portal-desktop-qa-nextC (branch fix/qa-224-226-task-project), changes uncommitted.

## Verification

2026-12-05, mode tauri (instance 2). Scripts `QA-224-board-and-chip.mjs`, `QA-226-restore.mjs`.

- Board columns read "To Do", "In Progress", "Completed"; the word "Backlog" no longer appears anywhere on /tasks. A task created with the default status (To Do) sits in the "To Do" column (`QA-224-after-board-scoped-to-project.png`, `QA-226-after-restored-task-in-to-do-column.png`).
- Archive: cancelled the fixture task, opened Archive (it is listed), Restore: toast `"QA Task One" is back in To Do`, backend status `pending`, the task is in the To Do column (`QA-226-after-restore-toast-back-in-to-do.png`).
- Neighbourhood: the form's Status select, the task page badge and the columns all say "To Do". Seen again, already known (QA-227): at 1280 px the "Completed" column heading is cut off at the right edge of the board.

Result: fixed. Also verified with QA-224.
