---
id: QA-287
title: "Task Project picker prints \"spring-boot ()\" for same-named projects that have no folder path"
status: verified
severity: polish
kind: copy
area: tasks (TaskProjectSelect)
mode: tauri
found: 2026-12-05
---

## Use case

Pick the project for a task in /tasks/create or /tasks/<id>/edit.

## Steps

1. With projects that share a name and have no folder path (the owner's data has several: spring-boot x2, jenkins x2, templates x2, plugins, dev-pilot), open /tasks/create and open the Project picker.
2. Type "spring-boot" to jump to it.

## Expected

Same-named projects are told apart by their folder when they have one; when the path is empty, show the bare name (or the id / "no folder") instead of an empty bracket pair.

## Actual

The label is "spring-boot ()", "jenkins ()", "jenkins ()", "templates ()", "templates ()", "plugins ()", "dev-pilot ()" (8 options end in "()"). The brackets carry nothing and the two entries of a pair stay indistinguishable. Same-named projects that do have a path read fine ("hearth (D:\projects\hearth)").

## Evidence

`.claude/qa/shots/QA-287-before-task-project-picker-empty-parentheses.png`

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-287-picker-empty-parens.mjs` (prints the labels ending in "()").

## Fix

Root cause: `TaskProjectSelect.svelte` labelled every same-named project `name (path)` with no check that the path was non-empty, so path-less projects printed "spring-boot ()" and two of them stayed indistinguishable.

Fix: the label logic moved into a pure helper, `projectOptions()` in `src/lib/domains/tasks/utils/projectOptions.ts`. A name used once stays bare; a shared name gets its folder; a shared name with no (or blank) folder gets `name (no folder, #<id>)`; two projects with the same name and the same folder get `name (folder, #<id>)`. Labels are unique and never end in empty brackets. The picker just calls it. No other caller used the old label code (grepped `nameCount` and `(${p.path})`).

Files: `src/lib/domains/tasks/utils/projectOptions.ts`, `projectOptions.test.ts` (new, 7 tests), `src/lib/domains/tasks/components/TaskProjectSelect.svelte`.
Checks: `pnpm check` 0 errors / 123 warnings (baseline 123, none from touched files); `pnpm lint` 0 errors / 3222 warnings (baseline 3222; prettier and "shadcn UI check passed"); `pnpm exec vitest run --project server` on the learning domain, settings/components/learning and tasks/utils/projectOptions: 3 files, 37 tests pass.
I chose the id over a created date because `normalizeProject` falls back to `new Date()` when a project has no created_at, which would print a made-up date. Not run against the live app (the repro scripts need an instance; none was started). Rerun `QA-287-picker-empty-parens.mjs`: expect no label ending in "()".
Worktree `D:/projects/portal-desktop-qa-nextD`, branch `fix/qa-283-285-286-287-learning-and-picker`, UNCOMMITTED.

## Verification

2026-12-05, mode tauri, dev instance 2 at 241516a1 (212 projects, 11 same-named groups).

- `CDP_PORT=9223 node .claude/qa/scripts/QA-287-picker-empty-parens.mjs`: no label ends in "()" (I made the script name its shot by outcome: `QA-287-after-task-project-picker-script-rerun.png`). Listing all 213 options of /tasks/create: 0 end in "()", 0 duplicate labels.
- Same name, no folder: `spring-boot (no folder, #173)` / `(no folder, #78)`, jenkins #80 / #86, templates #103 / #108, plugins `plugins (D:\projects\production\ai\plugins)` next to `plugins (no folder, #82)`, `dev-pilot (D:\projects\dev-pilot)` next to `dev-pilot (no folder, #162)`.
- Same name, different folders: `apps (D:\projects\portal-ui\apps)` / `apps (D:\projects\potal-vault\apps)` (id not added). Same name and same folder (hearth, mecha, nutri-flex, portal_web, dev-pilot-py): `name (folder, #id)`, as the fix describes. A name used once stays bare (`dev-pilot-sh`).
- /tasks/661/edit (project picker, first combobox): 213 options, none ending in "()", 8 "no folder" labels. I opened it and closed it without saving.

Shots: `QA-287-after-task-project-picker-no-folder-labels.png`, `QA-287-after-task-project-picker-same-named.png` (has a select-all highlight from my typing), `QA-287-after-task-edit-project-picker.png`.

Result: verified.
