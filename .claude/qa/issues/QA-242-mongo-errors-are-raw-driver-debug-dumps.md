---
id: QA-242
title: MongoDB errors reach the UI as raw driver Debug dumps (RawDocumentBuf hex, topology blobs, bare "invalid _id")
status: verified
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

Root cause: `mongo.rs::err` returned the driver's Debug tree (`e.to_string()`), and the UI added a stray `Error: ` through `String(e)`.

Change (commit 79d1ff2b):
- `describe()` in `mongo.rs` maps driver errors to one sentence and logs the raw error as a WARN (`[DbExplorer]MongoDB error from <addr>`); client-setup errors are logged too. "No suitable server (for example no primary)" has its own wording, TLS sources included: they get it instead of the TLS message when servers answered (`is_no_suitable_server`, shared by `selection_failure_message` and `is_connect_failure`).
- `parse_id` gives a specific message for null, regex and `$` ids.
- `MongoPane.svelte` and `SourceNode.svelte` show the text through `getErrorMessage` (no `Error: ` prefix). Save and Delete are disabled, with a hint, for a document whose `_id` is null or missing.

Files: `src-tauri/portal-core/src/domains/database_explorer/mongo.rs`, `src/lib/domains/database/components/MongoPane.svelte`, `SourceNode.svelte`, `src/lib/domains/database/utils/mongoPane.ts` (+ test).
Tests: at the first round `cargo test --lib database_explorer::mongo::` 14 passed, and 4 `#[ignore]` live tests passed read-only against the local mongod (wrong user, `$bogus`, port 27999); later rounds added tests. Not tested end to end through `fail`: the driver's `ErrorKind::ServerSelection` is `#[non_exhaustive]`; a live `#[ignore]` test covers TLS plus an unreachable host.
Gates before commit 79d1ff2b: prettier, eslint, check-shadcn-ui and vitest on its paths, whole-tree `pnpm check` 0 errors / 0 warnings, `cargo clippy --all-targets -- -D warnings` and `cargo test --lib database_explorer::mongo::` in a clean worktree; two independent reviewer rounds, their defects fixed. Not yet re-checked in the running app.
Re-check: `CDP_PORT=9223 node .claude/qa/scripts/QA-242.mjs`, then the duplicate `_id` insert and a null-`_id` row by hand.

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11 in a clean worktree; the fix commit 79d1ff2b is an ancestor).

Ran `QA-242-verify.mjs` (copy of QA-242.mjs, new shot names), `QA-242-verify-sources.mjs`, `QA-242-verify-writes.mjs`, `QA-242-verify-queries.mjs`, all with `CDP_PORT=9223`, against throwaway vault sources named "QA mongo ..." and the throwaway database. What the screen says now (no `Error: ` prefix, no Debug text, nothing overflows horizontally):
- Wrong credentials, sidebar (after ~7 s): "Authentication failed for user qa_nouser. Check the username, password and authentication database of this credential."
- Host down, 127.0.0.1:27999 (after ~22 s of "Loading..."): "Cannot reach 127.0.0.1:27999 (connection refused)".
- Host that does not resolve: "Cannot reach qa-no-such-host.invalid:27017 (host name not found)".
- Failing queries, "Query failed" panel: `{"a":{"$bogus":1}}` -> "Unknown filter operator $bogus"; `{bad` -> "invalid JSON: key must be a string at line 1 column 2"; a regex `(` -> "The server rejected the request: Regular expression is invalid: missing closing parenthesis (Location51091)" (readable, still carries the server code).
- Duplicate `_id` insert (toast): "Insert document failed - A document with this _id already exists". The app log line for the toast carries the same text.
- Null `_id` document: row labelled `null`; Save and Delete are disabled with "This document has a null _id, so it cannot be edited or deleted here."
- The raw driver text is still kept in the app log as a WARN (`MongoDB error from <addr>: Kind: ...`, 139 lines this session) and the fixture password does not appear in the log (0 hits).

Not exercised live: the 30 s query limit. The filter `$where` that would make a slow query is refused by the app ("$where is not allowed in a filter", shot `QA-242-after-slow-query-timeout.png`), and no other slow query exists on a 101-document fixture; the sentence "The query took longer than 30 s and was stopped" is covered only by the Rust unit test. Also not run: the TLS and "no suitable server" wordings (no TLS or replica-set source here).

Side notes (not filed): the Postgres source in the same sidebar (`fintrail-postgres (Docker)`) still shows an `Error: error returned from database: ...` prefix; it is outside this Mongo issue. An unreachable source keeps "Loading..." for ~22 s before the reason appears (it was ~15 s before); each failing source also logs a WARN per refetch (already noted in QA-256).

Result: fixed. Screenshots: `QA-242-after-three-source-errors-in-sidebar.png`, `QA-242-after-readable-errors-in-sidebar.png`, `QA-242-after-query-failed-readable.png`, `QA-242-after-invalid-json-filter.png`, `QA-242-after-duplicate-id-toast.png`, `QA-242-after-null-id-save-delete-disabled.png`.
