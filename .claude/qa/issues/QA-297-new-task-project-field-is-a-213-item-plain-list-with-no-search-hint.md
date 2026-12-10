---
id: QA-297
title: New Task "Project" is a plain 213-item list starting with ".net" and "@tanvoid0"; there is no search, and the recent or current project is not suggested
status: fixed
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

<!-- qa-tester: date, mode, what was rerun, result -->
