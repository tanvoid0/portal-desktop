---
id: QA-225
title: "Task \"Edit\" and \"Edit Task\" open two different editors with different fields"
status: verified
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11). Result: fixed.

Ran (fixture "QA verify A" #691 and "QA verify B" #690, created through the New Task form, deleted at the end): `QA-tasks-verify-4-detail.mjs`, `QA-tasks-verify-12-rail-edit.mjs`.
- Detail page `/tasks/691`: header has one "Edit"; Quick Actions lists only "Move to In Progress" and "Add Subtask" (0 buttons named "Edit Task"); footer hint reads "Ctrl+E to edit".
- Header Edit goes to `/tasks/691/edit`: full form with Title, Project, Tags, Assignee, Estimated and Actual time, Advanced Settings. Cancel returns to `/tasks/691`. Ctrl+E on the detail page lands on the same `/edit` page; browser Back returns to the detail.
- Board rail (click a card, `?task=690`): its Edit also goes to `/tasks/690/edit` (same form), Cancel returns to `/tasks/690`.
- Tags can now be changed from every Edit entry point (the original complaint); QA-370 below removed tags through this form.

Shots: `QA-225-after-task-detail-header.png`, `QA-225-after-edit-opens-full-form.png`, `QA-225-after-click-card-opens-detail.png`.
Not tested: clearing description / assignee / estimates / due date on the edit form (known, not part of this check).
