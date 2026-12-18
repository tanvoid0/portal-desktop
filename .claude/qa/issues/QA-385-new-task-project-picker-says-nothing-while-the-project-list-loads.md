---
id: QA-385
title: New Task "Project" picker lists only "No project" for several seconds while projects load, and a search says "No projects found."
status: fixed
severity: minor
kind: ux
area: tasks/create
mode: tauri
found: 2026-12-10
---

## Use case

Pick the project for a new task straight after opening the form.

## Steps

1. Reload `/tasks/create` (or open New Task right after starting the app).
2. At once, click the Project field and read the list.
3. Type `portal` into its search box.
4. Wait; the real list appears after roughly 3 to 10 s (project list of 213 on this machine).

## Expected

While the project query is pending the picker says so ("Loading projects...", as TaskPicker does with "Loading tasks..."), and a search does not claim there are no matches.

## Actual

- Right after opening: one row, "No project", nothing else, no spinner or text.
- After typing `portal`: "No projects found." although the projects simply have not arrived. The user may conclude there is no such project, or that the picker is broken.
- 9.3 s after opening the real list appears (213 options), the typed search then filters it.
- On the edit form the same wait is handled: the trigger reads "Loading project..." (`TaskProjectSelect.svelte` `triggerLabel`), but the open list has no equivalent.

`src/lib/domains/tasks/components/TaskProjectSelect.svelte`: `projectsQuery.isPending` is read only for the trigger label; the `Command.List` / `Command.Empty` do not use it. Compare `TaskPicker.svelte`, which shows "Loading tasks..." from `tasksQuery.isPending`.

Principle: show the loading state, never an empty-state message for data still on its way.

## Evidence

- `.claude/qa/shots/QA-385-before-project-picker-says-nothing-while-loading.png` (only "No project").
- `.claude/qa/shots/QA-385-before-project-picker-no-projects-found-while-loading.png` (typed `portal`, "No projects found.").
- Script output: `options right after opening: 1`, `typed "portal" while loading -> options: 0 | "No projects found." visible: 1`, `options appeared 9.3 s after opening`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-385.mjs` (instance 2; nothing is saved). The wait depends on machine load; the missing loading text does not.

## Fix

TaskProjectSelect: "Loading projects…" row and empty text while the query is pending. pnpm check clean; not seen live.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
