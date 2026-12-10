---
id: QA-254
title: Deleting the only document on the last page strands the pane on an empty "Page 3" ("No documents.")
status: verified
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11 in a clean worktree; the fix commit 79d1ff2b is an ancestor).

Ran `CDP_PORT=9223 node .claude/qa/scripts/QA-254-verify.mjs` (a copy of QA-254.mjs with the verdict text and shot name changed): `qa_many` topped up to 101 documents, went to page 3 (one document), opened it, Delete, Confirm. After the delete: "Document deleted" toast, `100 documents`, label `Page 2` with a full list, Prev enabled, Next disabled, editor closed ("Select a document."). Before the fix it was `No documents.` on `Page 3`. Verdict line: `ok`.

Also checked in `QA-245-254-edges.mjs`: a document opened on page 2 is closed by Prev (QA-245), and no "No documents." panel or "No more documents" note appears after the own-delete case.

Could not reproduce live: the "deleted elsewhere" case and the dirty-editor-while-the-page-empties case. The pane serves the cached page for 5 minutes (staleTime) and there is no Refresh control, so a document removed from outside stays listed and no refetch fires (focus and Prev/Next do not trigger one); see QA-388. The `No more documents` lower-bound branch is therefore only covered by the unit tests, not seen in the app.

Result: fixed for the reported scenario. Screenshot: `.claude/qa/shots/QA-254-after-steps-back-to-page-2.png`.
