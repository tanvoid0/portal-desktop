---
id: QA-297
title: New Task "Project" is a plain 213-item list starting with ".net" and "@tanvoid0"; there is no search, and the recent or current project is not suggested
status: verified
severity: minor
kind: ux
area: tasks/create
mode: tauri
found: 2026-12-04
---

## Use case

Attach a new task to the project I just added.

## Steps

1. Tasks > New Task > Project ("No project").
2. Open the dropdown and look for `qa-enduser-app` (the project added a minute earlier).

## Expected

A searchable picker, with the project I was just in (or filtered to in the left rail) at the top or preselected.

## Actual

- The dropdown shows 214 options alphabetically (".net", ".net Desktop", "@tanvoid0", "agent-platform", ...) with six visible at a time. There is no search box. Typing letters does jump to a match (I tried "qa-end" and it worked), but nothing hints that.
- Opening New Task with a project selected in the left rail does not carry it over; it still says "No project".
- Archived projects are mixed into the same list.
- Good: the field exists and the project appears on the card and in the rail afterwards (QA-224 was fixed). This is only about finding it.

Principle: Fitts/Hick; long lists need search and sensible defaults. A project combobox already exists in the app (`ProjectCombobox`, per CLAUDE.md) and is the obvious pattern.

## Evidence

`.claude/qa/shots/QA-297-before-project-picker-213-items.png`.

## Repro

Manual, steps above. Related: QA-287 (empty parentheses for same-named projects, in progress).

## Fix

Root cause: the project field was the generic `Select` (no search, 214 rows, archived mixed in).

Change (commit 7409caa0): `TaskProjectSelect.svelte` is a searchable combobox (by name or folder, "No project" first, archived projects under "Archived"), used by the new-task and edit forms. Carrying the rail's project into New Task already shipped in 7c09d72b (QA-224).
Files: `TaskProjectSelect.svelte`, `utils/projectOptions.ts` (+ tests).
Owner call raised: there is no "recent projects" group in the picker.
Gates before commit 7409caa0: prettier, eslint, check-shadcn-ui and vitest on its paths, whole-tree `pnpm check` 0 errors / 0 warnings, `cargo test domains::tasks::` 7 passed, clippy clean; reviewer rounds, their defects fixed. Not yet re-checked in the running app.

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11). Result: fixed (the loading gap is filed separately as QA-385).

Ran `QA-tasks-verify-3-create.mjs`, `QA-tasks-verify-6-project-kept.mjs`, `QA-tasks-verify-10-pickers-keyboard.mjs`, `QA-tasks-verify-10a-archived-group.mjs`, `QA-tasks-verify-14-narrow.mjs`.
- The Project field is a combobox with a visible search box "Search projects by name or folder...". Once loaded: "No project" first, then 123 active projects, then 89 archived ones in their own group (213 options). Same-named projects now carry their folder or "(no folder, #173)" (QA-287).
- Search by name: `portal_d` finds portal_desktop (with `D:\projects\portal-desktop` under it) and portal_disk_utility; by folder: `portal-desktop` finds both projects in that folder; no match shows "No projects found."; choosing "No project" clears the field.
- Keyboard only: clicking the "Project" label opens it; Tab from Description lands on the trigger, Enter opens it with focus in the search box, ArrowDown + Enter picks, the popover closes and focus returns to the trigger.
- Persisted: the task created with portal_desktop shows "Project portal_desktop" on the detail page and the edit form reads "Loading project..." for about 3 s and then "portal_desktop"; saving the edit while it still said "Loading project..." did not drop the project.
- 1024x600: popover 446 px, inside the viewport.
- No "recent projects" group (owner call, as stated in Fix).
- New: the list is only "No project" with no loading text for 3 to 10 s after the form loads (QA-385).

Shots: `QA-297-after-project-picker-search.png`, `QA-297-after-project-picker-bottom-of-list.png`, `QA-297-after-project-picker-no-match.png`, `QA-297-after-edit-form-project-trigger.png`, `QA-297-after-project-picker-open-1024.png`. (`QA-297-after-project-picker-open.png` and `...-open-while-loading.png` were taken before the list had loaded, see QA-385.)
