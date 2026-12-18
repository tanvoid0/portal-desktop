---
id: QA-388
title: The Mongo document list never refreshes - a document added or deleted elsewhere stays invisible / listed, and the pane has no Refresh control
status: verified
severity: minor
kind: ux
area: database/mongo
mode: tauri
found: 2026-12-10
---

## Use case

Browse a collection while another client (a script, an app, mongosh) writes to it, and expect to see the
current documents. The same expectation as QA-264 (Redis key list), on the MongoDB pane.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-388.mjs`. By hand: open a collection with one document, insert a
   second one from another client, then press Enter in the filter box, open another collection and come back, or
   use Prev / Next.

## Expected

A way to re-read the page (a Refresh button on the pane; and/or Enter in the filter with the same text re-queries;
and/or re-opening the collection reads again), so the count and the list follow the collection.

## Actual

The pane keeps showing what it first read: `1 documents` and the old row, while the collection holds 2 (checked over
the rpc). Enter in the filter, leaving the collection and re-opening it, and a window-focus event change nothing. The
pane has no Refresh / Reload button (0 found). Only a full page reload shows the new document. Documents deleted
elsewhere stay listed too; a stale row is still clickable. Cause: the app-wide `staleTime: 5 min` in
`queryClient.ts` applies to `mongoDocs` (`MongoPane.svelte:73` sets no override) and the same key is reused for the same
filter and page.

Not a data-loss path: Save on a document that was deleted elsewhere is refused with "Replace document failed - no
document with that _id - nothing replaced" (seen in this session), so the stale row does not write anything.

## Evidence

`.claude/qa/shots/QA-388-before-added-elsewhere-not-listed.png` (and `-2`: a rerun with the corrected verdict check);
repro output `BUG: the list still says 1 document, the collection holds 2`, `Refresh/Reload buttons in the pane: 0`.
Related: QA-264 (the Redis pane, same root cause, still open).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-388.mjs` (uses and empties `portal_qa_scratch.qa_stale` only).

## Fix

Added a Refresh button to MongoPane and staleTime 0 on the docs query so re-opening re-reads. Not run against a live Mongo (unverified).

## Verification

Verified.

Date: 2026-12-19
Mode: dev:web against the real dev daemon and the real local mongod (127.0.0.1:27017, source sdk:mongodb). Fixture: collection portal_qa_scratch.qa_b10a_stale (mine; emptied at the end; Portal cannot drop a collection, so the empty collection remains). Script: scratchpad v388.mjs.

Steps
1. Inserted 1 doc, opened the collection in /database: "1 document"; the pane has 1 Refresh button (QA-388-before-refresh.png).
2. Inserted a second doc through the rpc (collection holds 2). Enter in the filter: still "1 document" (expected per the issue's and/or wording). Click Refresh: "2 documents" (QA-388-after-refresh-added.png).
3. Added a third doc, left the collection and re-opened it: "3 documents" (re-open re-reads, staleTime 0).
4. Deleted a doc elsewhere, Refresh: "2 documents", matches the backend (QA-388-after-refresh-deleted.png). Refresh is enabled when idle.

Not covered
- Enter in the filter with unchanged text still does not re-query (the Refresh button covers it). Window focus not tried.
