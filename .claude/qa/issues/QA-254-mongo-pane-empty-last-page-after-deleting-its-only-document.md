---
id: QA-254
title: Deleting the only document on the last page strands the pane on an empty "Page 3" ("No documents.")
status: fixed
severity: minor
kind: bug
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Clean up documents in a collection whose length is just over a page boundary (101 documents, 50 per page).

## Steps

`node .claude/qa/scripts/QA-254.mjs` (scratch collection `portal_qa_scratch.qa_many`; tops it up so page 3 holds exactly
one document, goes to page 3, deletes that document and confirms).

## Expected

After the delete the pane steps back to the last page that still has documents (page 2), or at least shows a clear
empty state that does not read like an error.

## Actual

The count updates to `100 documents` but `page` stays 3: the list says `No documents.`, the label `Page 3`, Prev enabled,
Next disabled, and the user has to press Prev themselves. `MongoPane.svelte` `proceed()` invalidates the query but never
clamps `page` to `ceil(total / PAGE_SIZE)`.

## Evidence

`.claude/qa/shots/QA-254-before-empty-last-page-after-delete.png`; repro output
`after delete: 100 documents | New document | No documents. | Select a document. | Prev | Page 3 | Next`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-254.mjs`

## Fix

Root cause: after the only document on the last page was deleted, the pager stayed on an empty page past the end.

Change (commit 79d1ff2b): an `$effect` with `pageWhenEmpty(page, total, pageSize)` (`utils/mongoPane.ts`) steps back from an empty page, and stepping back with a clean editor closes the open document. When the total is stale or only a lower bound (a filter whose count timed out) and a page ahead comes back empty, Next stops and shows "No more documents" instead of bouncing back. The empty page index is remembered, whatever the total (a lower-bound total differs on every page), until a new filter or a write; the note waits for the refetch, so a delete that corrects the total shows none.
Files: `src/lib/domains/database/components/MongoPane.svelte`, `utils/mongoPane.ts` (+ test).
Gates before commit 79d1ff2b: prettier, eslint, check-shadcn-ui and vitest on its paths, whole-tree `pnpm check` 0 errors / 0 warnings, `cargo clippy --all-targets -- -D warnings` and `cargo test --lib database_explorer::mongo::` in a clean worktree; two independent reviewer rounds, their defects fixed. Not yet re-checked in the running app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
