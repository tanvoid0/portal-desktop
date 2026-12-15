---
id: QA-250
title: Mongo pane copy and labels - "1 documents", raw extended-JSON row labels, no collection title, "Select a table or view."
status: verified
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

Root cause: `idLabel` in `MongoPane.svelte` stripped only the ObjectId wrapper, the count string was always plural,
the pane had no title, and the empty prompt in `+page.svelte` said "Select a table or view." for every source kind.

Changes (`MongoPane.svelte`, `src/routes/database/+page.svelte`, `utils/mongoPane.ts` + `mongoPane.test.ts`):
1. Count is singular: "1 document" (`documentCount`).
2. `idLabel` reads canonical extended JSON as plain values: `-4`, `7`, `str-id`, `{"k":5,"n":-1}`,
   `2021-05-05T05:05:05Z`. Strings that look like numbers, null, booleans, 24-hex ids, dates or JSON keep their quotes so
   `"5"` and `5`, or `"null"` and null, differ (review round). Tests cover ISO-string and out-of-range `$date`.
3. The pane shows `db.collection` as its title.
4. The empty prompt is named after the source kinds present ("Select a table, view or collection.").
5. NOT done: the dark-theme low contrast of the shell-wide `PageError` title (item 5 in the issue is not Mongo-specific).

Checks: vitest database utils 43 passed; `pnpm check` 0 errors 0 warnings.
Caveat: `documentCount` still shows the backend's total, which can be an estimate (mongo.rs, pre-existing).

## Verification

Written into this file by the lead from the batch-4 session notes (that session could not edit `.claude/` and could not commit; the lead committed its work).

date: 2026-12-15
mode: browser on http://localhost:1420 (real backend via dev daemon 18421, vault locked). Not the desktop window.
verdict: VERIFIED

#### Rerun (read-only; no documents added)
1. Count singular: `portal_qa_scratch.qa_big` -> "1 document" (was "1 documents"); `qa_many` with filter `{"n": 3}` -> "1 document"; 101 -> "101 documents"; filter `{"n": -5}` -> "0 documents" + "No documents.".
2. Row labels in `qa_docs` (8 docs): `-4`, `7`, `str-id`, `{"k":5,"n":-1}`, `507f1f77bcf86cd799439011` (ObjectId, as before), auto ObjectIds, `2021-05-05T05:05:05Z` (date). The raw extended-JSON stays in the row's `title` tooltip. Was `{"$numberInt":"-4"}` etc.
3. Pane title: h2 `portal_qa_scratch.qa_docs` (also `title` attribute), above the filter, truncates on one line.
4. Empty prompt with Mongo + SQLite sources: "Select a table, view or collection." (was "Select a table or view.").
5. Side observation, dark `Query failed` title: now rgb(250,109,109) on rgb(18,18,18), readable (checked at 1024x600 dark).

Shots: QA-250-after-empty-prompt-names-collections.png, QA-250-after-mongo-pane-labels-2.png (the unsuffixed name belongs to the coder), QA-250-after-single-document-count.png, QA-250-after-query-failed-dark-1024x600.png.

#### Not verified / caveats
- A document with a null / missing `_id` (label "(no _id)" in the code): not exercised, it needs an insert into the scratch collection; left to the unit test.
- Date label is the full ISO timestamp, not `2021-05-05` as the issue suggested; readable, my call is that it is fine.
- Redis pane text not part of this issue; no Redis source here.
