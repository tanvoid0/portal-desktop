---
id: QA-253
title: Clicking another document (or applying a filter) throws away the unsaved text in the Mongo editor without asking
status: fixed
severity: minor
kind: ux
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Edit a long document, mis-click the next row in the list.

## Steps

`node .claude/qa/scripts/QA-253.mjs`: open a document in `portal_qa_scratch.qa_many`, type a new body in the editor,
click the next row.

## Expected

Either a "Discard changes?" confirm (the project uses `confirmAction()` for this kind of thing) or the edit is kept /
marked as modified.

## Actual

`pick(d)` overwrites `draft` unconditionally; there is no dirty state, no dialog. The edit is gone (`dialogs asking about
unsaved changes: 0`). By the code the same happens on Enter in the filter box (`applyFilter` clears the selection) and
on "New document" while another draft is open (not exercised). Nothing shows that the editor holds unsaved changes either.

## Evidence

`.claude/qa/shots/QA-253-before-unsaved-edit-silently-replaced.png`; repro output
`BUG: unsaved edit discarded without a prompt`.

- Also affects Redis (2026-12-03): typing in the string editor and then clicking another key row and back restores the server value (`"tiny"`), and clicking `New key` clears the editor draft; no prompt in either case (`redis-also-affects.mjs`, line `QA-253 (Redis)`).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-253.mjs`

## Fix

Cause: nothing compared the editor with what was loaded, so picking another document, New document, applying a filter or paging replaced the draft without a word.

Change (commit 79d1ff2b): `MongoPane.svelte` keeps a `baseline` and a `dirty` flag. `unlessDirty()` asks `confirmAction` ("Discard changes?") before a pick, New document, a filter and paging, and an "Unsaved changes" marker sits next to Save. The dirty flag does not depend on the edit scope: a read-only editor with changed text says "Unsaved changes. Editing is switched off here, so they cannot be saved." Selecting another collection or database in the tree asks first too (`onDirtyChange` plus a guard in `select()` in `src/routes/database/+page.svelte`), and the Data tab stays mounted while the Query tab is open, so a tab switch loses nothing.
Not covered: leaving the page through the nav is not guarded. The Redis half of this issue is untouched; it goes to the Redis cluster (same `isDirty` + `confirmAction` pattern as `MongoPane`).
Files: `MongoPane.svelte`, `src/routes/database/+page.svelte`, `src/lib/domains/database/utils/mongoPane.ts` (+ test).
Gates before commit 79d1ff2b: prettier, eslint, check-shadcn-ui and vitest on its paths, whole-tree `pnpm check` 0 errors / 0 warnings, `cargo clippy --all-targets -- -D warnings` and `cargo test --lib database_explorer::mongo::` in a clean worktree; two independent reviewer rounds, their defects fixed. Not yet re-checked in the running app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
