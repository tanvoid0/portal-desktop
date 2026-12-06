---
id: QA-325
title: Tasks List view - the per-row status-toggle button is an icon-only button with no accessible name (the Kanban one is "Toggle task status")
status: verified
severity: minor
kind: a11y
area: tasks (TaskList.svelte)
mode: tauri
found: 2026-12-06
---

## Use case

Move a task along (To Do > In Progress > Completed > Cancelled) from the List view, with a screen reader, voice control or the keyboard-only "what is this control" check.

## Steps

1. Tasks, switch to the List view (`/tasks?view=list`).
2. Inspect the round status icon at the right end of each row (Kanban card: the same control).
3. Read its accessible name (aria-label, title, text): `CDP_PORT=9223 node .claude/qa/scripts/QA-325.mjs`.

## Expected

The same name the Kanban card gives it: `aria-label="Toggle task status"` plus `title` (QA-069 added both to `KanbanTaskCard.svelte`). Ideally it names the result ("Mark complete"), see QA-295.

## Actual

The List view button has neither `aria-label` nor `title` nor text, only an SVG. On a 97-task instance the script finds 117 visible buttons with no name at all (the row status toggles, plus subtask rows; the earlier row-button probe in `QA-289-verify.mjs` printed `["|Create subtask","|"]` for one row: the second is the toggle), and 0 buttons named "Toggle task status" in the List view. Voice control ("click Toggle task status") and screen readers announce just "button". The adjacent "Create subtask" button has a `title` only.

Where: `src/lib/domains/tasks/components/TaskList.svelte` around line 130 (`<Button onclick={... handleTaskStatusToggle(task.id)} variant="ghost" size="sm" class="h-8 w-8 p-0">` with only the `<Icon>` inside; the subtask row at about line 239 is the same). Compare `KanbanTaskCard.svelte` lines 218 to 233.

Since QA-289 this button can also file the task under Archive on its fourth press (it cycles pending, in-progress, completed, cancelled), so an unnamed control now has a bigger effect than before.

Principle: icon-only buttons need a label (WCAG 4.1.2 name, role, value); one control, one name across views.

## Evidence

`.claude/qa/shots/QA-325-before-list-view-status-toggle-unnamed.png`; script output: `visible buttons with no aria-label, title or text: 117`, `buttons named "Toggle task status" in List view: 0`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-325.mjs` (read-only; exits 1 while the bug exists)

## Fix

Root cause: the status-toggle `Button` in `TaskList.svelte` (task row and subtask row) had only an `<Icon>` child, no `aria-label`, `title` or text, so it had no accessible name (Kanban's `KanbanTaskCard` got its label in QA-069).

Fix: both buttons now get `aria-label` and `title` from one helper, `taskStatusToggleLabel(title, status)` in `tasks/utils/taskDisplay.ts`: `Toggle task status: <task title> (<status>)`, with the status text from the shared `taskStatusLabel` ("To Do", "In Progress", ...). That keeps the Kanban wording as the prefix (so "Toggle task status" still finds the control in both views), names which task it acts on, and puts the current state, which the icon shows only by shape and colour, into the name (and into the tooltip for pointer users). The name follows the status as the toggle cycles it. The Kanban card keeps its own "Toggle task status" label (unchanged); it could adopt the same helper later. The same `TaskList` serves `/github/issues`, which gets the same names.

Files: `src/lib/domains/tasks/components/TaskList.svelte`, `src/lib/domains/tasks/utils/taskDisplay.ts` (+ `taskDisplay.test.ts`, 3 tests).
Checks: `vitest --project server` (see QA-300 run, all pass); `pnpm check` 0 errors (123 existing warnings, none new); `pnpm lint` exit 0 (prettier clean, eslint 0 errors, only the repo's existing prefer-const warnings on $props(), shadcn check passed).
Not run live: `CDP_PORT=9223 node .claude/qa/scripts/QA-325.mjs` should now print 0 unnamed buttons and a non-zero count for "Toggle task status" (the role-name match is a substring match), exit 0.
Other ids: none (QA-295's "name the result" idea is not done: the name states the current status, not the next one).

## Verification

2026-12-07, tauri (throwaway instance 2, vite from the worktree at `9a0647e3`, debug exe `D:\build\qa-exe-main`). **Verified.** Script: `QA-325-verify.mjs` in the main checkout (the probe of `QA-325.mjs` unchanged, shot renamed so nothing is overwritten, plus the checks below).

- `/tasks?view=list`: 0 visible buttons without a name (was 117), 119 buttons matching "Toggle task status" (was 0); `title` equals `aria-label` on each.
- Fixture task: `Toggle task status: QA 325 parent task (To Do)`, one press `(In Progress)`, next `(Completed)`; the old name is gone each time. Its subtask row is named the same way. The fourth press (Cancelled) was not made.
- Kanban view still has its "Toggle task status" buttons (44).
- `/github/issues`: 0 unnamed buttons, but the list itself could not be shown ("Stored GitHub token can't be read" on this instance), so its row names were not seen live.

Shots: `QA-325-after-list-view-status-toggle-named.png`, `QA-325-after-list-view-status-name-follows-status.png`, `QA-325-after-list-view-subtask-toggle-named.png`, `QA-325-after-github-issues.png`.
