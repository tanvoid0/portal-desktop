---
id: QA-250
title: Mongo pane copy and labels - "1 documents", raw extended-JSON row labels, no collection title, "Select a table or view."
status: open
severity: polish
kind: copy
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Read the Mongo pane without having to decode it.

## Steps

`node .claude/qa/scripts/QA-250.mjs` (adds a few documents with typed `_id`s to `portal_qa_scratch.qa_docs`).

## Expected / Actual

1. Count: `1 documents` (collection with one document). Needs singular.
2. Row labels strip only the ObjectId wrapper (`idLabel` in `MongoPane.svelte:46`); every other `_id` type shows
   canonical extended JSON: `{"$numberInt":"-4"}`, `{"$numberLong":"7"}`,
   `{"k":{"$numberLong":"5"},"n":{"$numberInt":"-1"}}`, `{"$date":{"$numberLong":"1620191105000"}}`, `"str-id"` (with quotes).
   A null `_id` row is labelled `null`. Rows are the only per-document hint (nothing from the document body), so a collection of
   numeric / string ids reads as noise. Suggest `-4`, `7`, `2021-05-05`, `str-id`, and optionally a type chip or a one-line preview.
3. The pane never says what it is showing: no `portal_qa_scratch.qa_docs` title (the confirm dialog is the first place the
   namespace appears), so after scrolling the 130-row sidebar there is no confirmation of the open collection.
4. Empty selection text for a Mongo source is `Select a table or view.` (`+page.svelte:140`); a Mongo source has collections.
5. Side observation, shell-wide not Mongo-specific: in the dark theme the `PageError` title ("Query failed") is a dark red
   on near-black, low contrast (`sweep-database-mongo-query-failed-dark.png`).

## Evidence

`.claude/qa/shots/QA-250-before-mongo-pane-labels.png`; repro prints the labels and `1 documents`.
Dark theme and the delete dialog otherwise render correctly: `sweep-database-mongo-pane-dark.png`,
`sweep-database-mongo-delete-dialog-dark.png`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-250.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
