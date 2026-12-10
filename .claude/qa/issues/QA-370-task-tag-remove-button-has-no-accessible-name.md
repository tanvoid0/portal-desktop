---
id: QA-370
title: Task form tag remove (x) button has no accessible name
status: verified
severity: minor
kind: a11y
area: tasks/create, tasks/[id]/edit
mode: tauri
found: 2026-12-07
---

## Use case

Remove a tag from a task, with a screen reader or any tool that goes by control names.

## Steps

1. Tasks > create.
2. Type `qa-tag` in "Add a tag..." and press Enter.
3. Read the name of the x button inside the tag chip.

## Expected

A name that says what it does, for example "Remove tag qa-tag".

## Actual

The button holds only an icon: no `aria-label`, no `title`, no text. Its name reads as an empty string.
`src/lib/domains/tasks/components/TaskTagInput.svelte`, the `Button` next to the tag text.

## Evidence

`.claude/qa/shots/QA-370-before-tag-remove-no-name.png`
(script output: `remove button accessible name: ""`)

## Repro

`node .claude/qa/scripts/QA-200-live-4-taskform.mjs` against instance 2 on CDP :9223 (first line of output).
Nothing is saved.

## Fix

Root cause: the tag chip's remove `Button` held only an icon (and the add-tag "+" button likewise), so both had an empty accessible name.

Change: `TaskTagInput.svelte` gives the remove button `aria-label`/`title` "Remove tag <tag>" and the "+" button "Add tag".
Files: `src/lib/domains/tasks/components/TaskTagInput.svelte`.
Checks: `pnpm check` (0 errors, 0 warnings), eslint --max-warnings 0 and prettier --check on the touched paths, `node scripts/check-shadcn-ui.mjs`, `vitest --run src/lib/domains/tasks src/lib/domains/dashboard` (56 tests). Not re-run live: no dev instance was started (lead is building one), so the tester should re-check in the app.
Re-check live: create or edit a task, add `qa-tag`; the chip's x button reads "Remove tag qa-tag" (`QA-200-live-4-taskform.mjs` first line should no longer print an empty name). The repro script targets CDP :9223, which was not up here.

Also (review round 2, commit 7409caa0): removal of the last tag now sticks. It had the same root cause as QA-296: an edit left an empty list as "undefined, leave as is"; an edit now always sends the list (`utils/listForSave.ts`).

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11). Result: fixed, including the "last tag removal persists" part.

Ran `QA-tasks-verify-3-create.mjs` and `QA-tasks-verify-5-edit-persist.mjs` (own checks by aria-label; the original `QA-200-live-4-taskform.mjs` was not rerun because it also writes theme screenshots).
- Create form, tags `qa-tag` and `qa-keep`: the chip buttons are named "Remove tag qa-tag" and "Remove tag qa-keep" (aria-label and title); the "+" button is named "Add tag" (it was unnamed too).
- Persistence: saved the task with both tags. Edit: removed `qa-keep`, saved, reloaded the detail: only `qa-tag` listed. Edit again: removed `qa-tag` (the last tag) and the last dependency chip, saved, hard reload: the detail page has no Tags section and the edit form shows 0 tag chips and 0 dependency chips, project still portal_desktop.

Shots: `QA-370-after-last-tag-and-last-dependency-removed-before-save.png`, `QA-370-after-last-tag-removed-persists-detail.png`, `QA-370-after-edit-form-empty-tags-and-deps-after-reload.png`.
