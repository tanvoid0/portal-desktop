---
id: QA-385
title: New Task "Project" picker lists only "No project" for several seconds while projects load, and a search says "No projects found."
status: verified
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

TaskProjectSelect: "Loading projects�" row and empty text while the query is pending. pnpm check clean; not seen live.

## Verification

Reopened.

Date: 2026-12-18. Mode: dev:web (Edge headless via Playwright, UI :1420, dev daemon :18421).

Steps
1. Delayed `get_all_projects` by 8 s (route), cold-loaded /tasks/create, opened Project picker. Saw "No project" plus a "Loading projects?" row; trigger "No project"; typing `portal` shows the loading row, not "No projects found." (QA-385-after-loading.png, QA-385-after-loading-typed.png). The loading text is there.
2. Same cold load with NO delay: request get_all_projects finished at ~0.8 s, but the picker stays on "Loading projects?" with only "No project" for 60 s+ (never lists the 2 projects).
3. Client-side navigation Tasks > New Task (warm cache): list shows both projects (QA-385-after-spa-nav.png).

Reopen repro
1. Open http://localhost:1420/tasks/create directly (hard load).
2. Click Project, wait 15-60 s. Expect the 2 projects; actual: only "No project" and role=status "Loading projects?" forever.

Problems
a) Text renders as "Loading projects" + U+FFFD (replacement char). TaskProjectSelect.svelte lines 120 and 138 contain a lone byte 0x85 (cp1252 ellipsis, invalid UTF-8) instead of the "…" used elsewhere in the file ("Loading project…"). Replace with a real ellipsis.
b) On a cold load the picker's projectsQuery stays isPending even though the backend answered; likely the query observer in the picker is not updated/settled when the form mounts on the first navigation (not seen on warm nav). Could not tell from here whether this predates the fix; the old picker showed the list eventually per the issue.


### Batch 10 re-check (2026-12-18)

Verified.

Date: 2026-12-19
Mode: dev:web (headless Edge via Playwright on http://localhost:1420, dev daemon :18421). Script: scratchpad v385.mjs / v385b.mjs.

Steps
1. Three separate fresh browser contexts, hard load of /tasks/create, wait for #project, wait 3 s, click Project: 3 of 3 listed the projects (9 options: No project + 8 projects), no "Loading projects" row left, no U+FFFD in the page (QA-385-cold1/2/3.png).
2. get_all_projects delayed 8 s via route, hard load, open picker: the picker shows "Loading projects…" (real U+2026 matched by regex, no U+FFFD); "No projects found." count 0, also after typing "qa run" while pending (QA-385-delayed-open.png, QA-385-delayed-typed.png). After the delay the picker listed the 2 matching "QA run details" projects (QA-385-delayed-after.png).
3. Client-side /tasks > New Task: picker lists No project + 8 projects (QA-385-spa.png).

Not covered / notes
- Two "Loading projects…" texts show at once while pending (centered empty text plus a row, see QA-385-delayed-typed.png); cosmetic, in SEEN-batch10-A.md.
- During the delayed run the dev daemon dropped once ("Portal's dev app stopped" dialog, probably the shared dev server rebuilding); the first delayed run's final list was invalid because of it, rerun cleanly.

## Fix (second pass)

Both problems from the batch 9 reopen, in `src/lib/domains/tasks/components/TaskProjectSelect.svelte`: the two lone 0x85 bytes (cp1252 ellipsis, shown as U+FFFD) are now a real `…`; and the cold-load hang was the query's field tracking: svelte-query only tells a component about the fields it has read so far, the list (the only reader of `isPending` and `data` while no project is chosen) is not rendered until the popover opens, so the answer that arrived first was never delivered and the list stayed on "Loading projects". The trigger now reads `isPending` (`aria-busy`), so the component follows the query from the start. Checked in `dev:web`: before, 3 of 3 hard loads of `/tasks/create` stayed on "Loading projects…" (query `success` in the cache, 2 projects); after, 3 of 3 list the projects and no U+FFFD is on the page. `pnpm check` clean; `eslint` and `prettier` clean on the file. Needs a tester to confirm, including the delayed-request case (the Loading row).
