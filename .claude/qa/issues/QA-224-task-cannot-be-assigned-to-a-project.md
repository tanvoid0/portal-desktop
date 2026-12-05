---
id: QA-224
title: "There is no on-screen way to put a task in a project"
status: verified
severity: major
kind: ux
area: tasks
mode: tauri
found: 2026-11-30
---

## Use case

Plan work for my project on the board.

## Steps

1. With two projects added, Tasks > New Task. Look for Project, also under Advanced Settings.
2. After creating, check Edit, Edit Task, the card right-click menu and Multi-Select.

## Expected

A Project picker on create and edit, and "Move to project" on a card.

## Actual

No project field anywhere. Card menu: Open, Set status, Create subtask, Copy ID, Open in Coder, Run agent here, Edit, Delete. Bulk bar: Select All, Clear, Delete. Every task lands in "No project", and the left rail never lists my projects, so the board's main way of organising work is unreachable by hand.

Principle: if the layout is organised by something, the user must be able to set it.

## Evidence

`.claude/qa/shots/QA-224-before-no-project-field.png`, `.claude/qa/shots/QA-224-before-no-project-in-advanced.png`, `.claude/qa/shots/QA-224-before-task-lands-in-no-project.png`

2026-12-04 (end-user run): from Tasks > New Task (`/tasks/create`) the form has Title, Description, Status, Priority, Type, Due Date, times, Tags, Assignee, Linked Document and Advanced Settings; no Project field. The board's left rail lists only projects that already have tasks (the new project E2e App is absent), so there is no way to start a task inside it. `.claude/qa/shots/sweep-e2e3-tasks-create-form.png`, `.claude/qa/shots/sweep-e2e3-tasks-board.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the link already existed in the data model (`resource_type = 'project'`, `resource_id = <project id>`; the card chip and the detail "Project" button read it) but no form wrote it, so only the MCP/agents could put a task in a project. Separately the backend could never remove a link: `update_task` treats `None` as "leave unchanged" and also drops empty strings, so an edit form had no way to clear one.

Fix (wire format and semantics unchanged; one additive optional field):
- New `TaskProjectSelect.svelte` (shadcn Select wrapper over the existing projects Query; "No project" is the first option; a link to a project that is loading or deleted stays selectable as "Loading project..." / "Unknown project" so saving never silently drops it; same-named projects show their path). `ProjectCombobox` was not used: it is path-based, auto-selects the first project and has no clear option.
- Picker added to the full create/edit form (`TaskForm.svelte`, so `/tasks/create` and `/tasks/<id>/edit`) and to the inline "Edit" on the task page and board rail (`TaskDetailEditForm.svelte` + `TaskDetail.svelte`), so both editors have it.
- `utils/taskProject.ts` (`taskLinkPatch`) works out what to send: set / replace when changed, `clearResource` when the picker goes back to "No project", nothing when unchanged. A task has one link slot, so project and document replace each other (the form says so when a document is linked); links of other kinds (GitHub issue) are never wiped by an unrelated edit. Side effect: dropping a document link in the form now persists (it used to stay).
- Clear: `clear_resource: Option<bool>` on `UpdateTaskCommand`, `clear_resource: bool` (serde default) on `UpdateTaskRequest`; the repository nulls `resource_id`/`resource_type` when set. Persistence on create already worked (command and repository pass both fields through); on update they were already set-only.
- Board "New task" while a project is selected opens `/tasks/create?project=<id>` and the form starts in that project (this is how a project that has no tasks yet is reachable from the board).
- Already present, unchanged: the project chip on board cards / list rows (All projects view) and the detail Project button both link to `/projects/<id>`; they update through the existing task query invalidation after a save.

Files: `src/lib/domains/tasks/components/{TaskProjectSelect(new),TaskForm,TaskDetail,TaskDetailEditForm}.svelte`, `src/lib/domains/tasks/utils/taskProject.ts` + `taskProject.test.ts` (new), `src/lib/domains/tasks/{types/index.ts,services/tauriTaskService.ts,state/taskManager.svelte.ts}`, `src/routes/tasks/create/+page.svelte`, `src-tauri/portal-core/src/domains/tasks/repositories/task_repository.rs` (field, clear step, unit test `clear_resource_detaches_the_link_and_nothing_else_does`), `src-tauri/src/domains/tasks/commands.rs`.

Checks: `pnpm exec vitest run src/lib/domains/tasks/utils/taskProject.test.ts --project server` 12/12 passed. `pnpm lint` exit 0 (prettier clean, eslint 0 errors / 3225 pre-existing warnings, "shadcn UI check passed"). svelte-check with `$lib` pointed at this worktree: 4375 files, 0 errors, 123 warnings (same `state_referenced_locally` kind already in `TaskForm`). The stock `pnpm check` in this worktree is not meaningful: `node_modules` is a junction to the integ tree so `$app/tsconfig` maps `$lib` to the integ sources (53 errors: 52 missing `./$types` in untouched routes, 1 `defaultProjectId` not in the integ copy of `TaskForm`'s props). Rust NOT compiled or tested (cargo not run here): run `cargo check` and `cargo test -p portal-core clear_resource` before merging. Live app not run.

Not covered: a "Move to project" item in the card right-click menu and the multi-select bar (QA-224 expected list); the plumbing (`clearResource` / project link patch) is in place if wanted. MCP: no impact (optional field; existing calls unchanged); `portal.js` `update` still cannot clear a project (it drops empty values), could pass `clear_resource` later.

Worktree: D:/projects/portal-desktop-qa-nextC (branch fix/qa-224-226-task-project), changes uncommitted. Same worktree also fixes QA-226.

## Verification

2026-12-05, mode tauri (instance 2, rpc :18422; the Rust side of the fix, `clear_resource`, was compiled into the debug exe, so the backend path is exercised too). Fixtures "QA Run A" / "QA Run B" projects, tasks "QA Task One" and "QA Task Doc" (linked to a document "QA Doc"). Scripts `QA-224-create-with-project.mjs`, `QA-224-board-and-chip.mjs`, `QA-224-edit-flows.mjs`, `QA-224-document-link-kept.mjs`, `QA-224-narrow.mjs`.

- /tasks/create has a Project field right under Description, default "No project" (`QA-224-after-create-form-with-project-field.png`). Created "QA Task One" with project "QA Run A": task id 662, backend `resource_type project`, `resource_id 278`, status pending.
- Board: left rail now lists "QA Run A 1" (a project that had no tasks before); scoping to it shows the card (`QA-224-after-board-scoped-to-project.png`). In "All projects" the card chip "QA Run A" opens `/projects/278`; the Project button on the task page (`/tasks/662`, Task Information > Project) also opens `/projects/278`.
- "New Task" while the board is scoped to QA Run A opens `/tasks/create?project=278` with Project = QA Run A already chosen (`QA-224-after-new-task-from-scoped-board.png`).
- Full editor (`/tasks/662/edit`): A -> B saved (backend project:279); B -> "No project" saved and the link is really null/null in the backend; after a reload the editor reads "No project" and the task page shows no Project row. Inline Edit on the task page: none -> A saved, A -> none saved and cleared in the backend, still none after a reload. (`QA-224-after-link-cleared-detail.png`, `QA-224-after-inline-edit-open.png`.)
- Task linked to a document ("QA Task Doc", `document:6`): editing only the description in the full editor and again inline kept `document:6` both times. The editor shows "Linked Document: QA Doc" and, before a project is picked, the note "This task is linked to a document. A task links to one project or one document, so choosing a project replaces the document link." After picking a project the note disappears and the document slot reads "Link Document" (unsaved; Cancel kept `document:6`). Fine, not filed.
- Narrow: at 600x900 Status, Priority, Type and Due Date stack to one column (x = 32 for all, no horizontal overflow); at 1024x600 they stay two-up. At 600 the nav drawer pops open over the form by itself: that is a shell problem, filed as QA-288.
- Picker with the owner's 216 projects: the list loads in under a second, "No project" first, type-ahead jumps to a match ("qa run a" highlights QA Run A), same-named projects show their folder. Small copy nit filed as QA-287 (path-less same-named projects read "spring-boot ()").

Not covered (as the Fix says): "Move to project" on the card menu and the multi-select bar. Result: fixed.
