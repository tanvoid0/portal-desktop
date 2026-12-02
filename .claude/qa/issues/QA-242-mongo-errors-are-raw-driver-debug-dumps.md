---
id: QA-242
title: MongoDB errors reach the UI as raw driver Debug dumps (RawDocumentBuf hex, topology blobs, bare "invalid _id")
status: open
severity: minor
kind: copy
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Something goes wrong (wrong password, host down, bad filter operator, duplicate `_id`, query too
slow) and the owner needs to know what to do about it. Project rule: failures are shown readably
on screen and recorded in the app log.

## Steps

1. `node .claude/qa/scripts/QA-242.mjs` (adds two throwaway vault sources, then loads `/database`
   and applies the filter `{"a":{"$bogus":1}}`).
2. Or by hand: add a MongoDB vault credential with a wrong user / an unreachable port and watch the sidebar;
   in a collection type an unknown operator in the filter; insert a document whose `_id` already exists;
   run a filter that exceeds 30 s.

## Expected

One readable sentence per failure: "Authentication failed for user qa_nouser", "Cannot reach
127.0.0.1:27999 (connection refused)", "Unknown filter operator $bogus", "A document with this
_id already exists", "The query took longer than 30 s and was stopped".

## Actual

`mongo.rs::err` just does `e.to_string()` on `mongodb::error::Error`, which prints the driver's Debug
tree. On screen:

- wrong credentials, sidebar: `Error: Kind: SCRAM failure: Authentication failed., labels: {}, source: Some(Error { kind: Command(CommandError { code: 18, code_name: "AuthenticationFailed", ... wire_version: None, source: None, server_response: None }), server response: None`
- host down (after a 15 s "Loading..."): `Error: Kind: Server selection timeout: No available servers. Topology: { Type: Single, Servers: [ { Address: 127.0.0.1:27999, Type: Unknown, Error: Kind: I/O error: No connection could be made because the target machine actively refused it. (os error 10061), labels: {"RetryableError", "SystemOverloadedError"} ...`
- unknown operator / 30 s timeout, "Query failed" panel: `Error: Kind: Command failed: Error code 2 (BadValue): unknown operator: $bogus, labels: {}, source: None, server response: Some(RawDocumentBuf { data: "57000000016f6b00..." })` - the unbreakable hex string overflows the card and adds a horizontal scrollbar to the whole page.
- duplicate `_id` insert (toast): `Error: Kind: An error occurred when trying to execute a write operation: WriteError(WriteError { code: 11000, code_name: None, message: "E11000 duplicate key error collection: ..." , details: None }), labels: {}, source: None, server response: None`
- null `_id` document: the row is selectable and Save / Delete are enabled, but every attempt fails with the bare `Error: invalid _id` (the confirm dialog even shows `deleteOne({_id: null})` first). Nothing says that documents with a null `_id` cannot be edited here.
- every message carries a stray `Error: ` prefix (the UI uses `String(e)`).

The app log records the same raw text (`db_mongo_list_databases failed: Kind: SCRAM failure ...`),
and no credential leaked into it (checked for the password and a URI password).

## Evidence

`.claude/qa/shots/QA-242-before-raw-driver-errors-in-sidebar.png`,
`QA-242-before-query-failed-raw-hex-overflow.png`, `sweep-database-mongo-slow-filter-timeout.png`
(30 s limit, same dump), `sweep-database-mongo-error-toasts-stack-over-confirm.png` (duplicate key).
Code: `src-tauri/portal-core/src/domains/database_explorer/mongo.rs:36` (`fn err`), call sites
`.map_err(err)`; UI `SourceNode.svelte` (`String(dbs.error)`), `MongoPane.svelte:166`, `:108`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-242.mjs`
(clean up the two throwaway sources with `node .claude/qa/scripts/mongo-fixture.mjs --drop-creds`).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
