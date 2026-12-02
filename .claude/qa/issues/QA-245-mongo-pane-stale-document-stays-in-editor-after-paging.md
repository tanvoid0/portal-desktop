---
id: QA-245
title: Paging with Prev / Next leaves the previous page's document open in the editor, with no row highlighted
status: open
severity: minor
kind: bug
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Page through a collection, opening documents.

## Steps

1. `node .claude/qa/scripts/QA-245.mjs` (uses `portal_qa_scratch.qa_many`, 101 documents). By hand:
   open a collection with more than 50 documents, click the first document, click Next.

## Expected

Paging clears the selection (as applying a filter does) or at least the editor and the list agree.

## Actual

The list shows page 2 but the editor still holds the page-1 document (`...bd82` while page 2 starts at
`...bdb4`), and nothing in the list is highlighted. With editing on, Save / Delete still act on that
off-screen document (the confirm dialog does show its `_id`, which is the only clue).
`MongoPane.svelte`: `applyFilter()` sets `selected = null`, but the Prev / Next handlers (`page += 1`) do not.

## Evidence

`.claude/qa/shots/QA-245-before-stale-document-after-next-page.png`,
`sweep-database-mongo-stale-editor-after-next-page.png` (the same on a real collection, read-only).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-245.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
