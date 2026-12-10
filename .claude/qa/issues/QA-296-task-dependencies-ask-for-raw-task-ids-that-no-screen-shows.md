---
id: QA-296
title: New Task > Advanced Settings asks for "Blocked By (Task IDs)" and "Blocks (Task IDs)" but task ids are not shown on any card or list
status: fixed
severity: minor
kind: ux
area: tasks/create
mode: tauri
found: 2026-12-04
---

## Use case

Say "this task is blocked by that one".

## Steps

1. Tasks > New Task > scroll to "Advanced Settings" and open it.
2. Read the Dependencies fields.
3. Go back to the board and look for the id of another task.

## Expected

A task picker (search by title), as the Project field has.

## Actual

- Two free-text fields labelled "Blocked By (Task IDs)" and "Blocks (Task IDs)".
- No board card or list row shows an id. The only places a number appears are the breadcrumb on the detail page ("#664") and a hidden right-click > "Copy ID". A newcomer has no way to know what to type, nor what format (comma separated?) is expected; no placeholder or help text.
- "Recurring Task" sits under the same "Advanced Settings" heading with its own "Select pattern..." field, so the section is long and unlabelled as to what is optional.
- Also on the basic form: "Actual Time (minutes)" is shown, prefilled 0, when creating a task that has not started.

Principle: recognition over recall; do not ask users to type internal identifiers.

## Evidence

`.claude/qa/shots/QA-296-before-dependencies-ask-for-task-ids.png`.

## Repro

Manual, steps above. Did not try saving a dependency.

## Fix

Root cause: two textareas parsed comma-separated task ids and no screen shows an id.

Change (commit 7409caa0): new `TaskPicker.svelte` (Popover + Command, the `ProjectCombobox` pattern): search by title or exact id (with or without `#`), multi-pick, chips with title and `#id`, no self-pick, open tasks first, at most 50 drawn, "Task not found #id" for a deleted task. The stored value is still `string[]`. Labels read "Blocked by" / "Blocks"; the section button reads "Advanced Settings (optional)"; "Actual Time" is hidden on create.
Round 2: a stored self-dependency shows as a removable "This task" chip; Blocked by and Blocks do not offer each other's picks; removing the last chip now persists (an edit always sends the list: `utils/listForSave.ts`; a Rust test proves `Some("[]")` clears).
Files: `TaskPicker.svelte`, `TaskFormAdvanced.svelte`, `TaskForm.svelte`, `utils/taskOptions.ts` (+ test), `utils/listForSave.ts`.
Pre-existing and not fixed (follow-up): clearing the description, assignee, estimates or due date on the edit form does not persist either (the same "undefined means leave as is" pattern in `TaskForm` and `tauriTaskService.convertTaskToTauriUpdateCommand`).
Gates before commit 7409caa0: prettier, eslint, check-shadcn-ui and vitest on its paths, whole-tree `pnpm check` 0 errors / 0 warnings, `cargo test domains::tasks::` 7 passed, clippy clean; reviewer rounds, their defects fixed. Not yet re-checked in the running app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
