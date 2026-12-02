---
id: QA-254
title: Deleting the only document on the last page strands the pane on an empty "Page 3" ("No documents.")
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
