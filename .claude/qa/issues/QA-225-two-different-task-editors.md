---
id: QA-225
title: "Task \"Edit\" and \"Edit Task\" open two different editors with different fields"
status: fixing
severity: minor
kind: ux
area: tasks/[id]
mode: tauri
found: 2026-11-30
---

## Use case

Change a task I just created (add a tag or an estimate).

## Steps

1. Open a task. Click Edit (top right). Cancel. Click Edit Task (Quick Actions).

## Expected

One editor.

## Actual

Edit turns the page into an inline form with Title, Description, Status, Priority, Type (free text) and Due Date only. Edit Task opens `/tasks/<id>/edit` with Type as a dropdown plus Estimated and Actual time, Tags, Assignee, Linked Document and Advanced Settings. After using Edit I concluded tags could not be changed.

Principle: same name and icon, same behaviour.

## Evidence

`.claude/qa/shots/QA-225-before-inline-edit-fewer-fields.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the detail view (`TaskDetail`) carried its own inline editor (`TaskDetailEditForm`: title, description, project, status, priority, free-text type, due date) behind the header "Edit" button, while Quick Actions "Edit Task" and the board's context-menu Edit went to the real form at `/tasks/<id>/edit` (`TaskForm`: type dropdown, estimates, tags, assignee, document, advanced). Two editors, two field sets, one name.

Change: one editor. Header "Edit" and Ctrl+E now go to `/tasks/<id>/edit`, like the context menu already did. The inline form, its edit state/save/cancel handlers and the Ctrl+S / Esc shortcuts are removed, the Save/Cancel buttons leave the header, and the duplicate "Edit Task" is dropped from Quick Actions. The keyboard hint now reads "Ctrl+E to edit".
Files: `src/lib/domains/tasks/components/TaskDetail.svelte`, `TaskDetailHeader.svelte`, `TaskQuickActions.svelte`; deleted `TaskDetailEditForm.svelte` (no other users).
Checks: `pnpm check` (0 errors, 0 warnings), eslint --max-warnings 0 and prettier --check on the touched paths, `node scripts/check-shadcn-ui.mjs`, `vitest --run src/lib/domains/tasks src/lib/domains/dashboard` (56 tests). Not re-run live: no dev instance was started (lead is building one), so the tester should re-check in the app.
Re-check live: open a task (page and board rail), Edit and Ctrl+E both land on the full form with Tags/Estimate/Assignee; Quick Actions no longer has "Edit Task". Cancel/Save return to `/tasks/<id>` (as before for the context-menu Edit). The old REGRESSION-tasks-board.md line that lists "Quick Actions (Toggle Status, Edit Task)" is now out of date.


## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
