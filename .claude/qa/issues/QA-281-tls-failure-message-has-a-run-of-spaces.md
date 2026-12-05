---
id: QA-281
title: "Postgres/MySQL TLS failure message has a run of spaces in the middle of the sentence"
status: verified
severity: polish
kind: copy
area: database/sql
mode: tauri
found: 2026-12-04
---

## Use case

Connect to a Postgres or MySQL source whose vault credential has ssl on and whose server has no TLS.

## Expected

"... (this credential has SSL turned on) ..." with single spaces.

## Actual

"(this          credential has SSL turned on)" - a string literal in `tls_failure_message` (`src-tauri/portal-core/src/domains/database_explorer/sql_server.rs`, near line 163) carries the source indentation instead of using a line continuation.

## Evidence

`.claude/qa/shots/QA-268-after-tls-error.png`.

## Repro

manual - QA-268 setup. A unit test that asserts the message contains no double space is enough.

## Fix

Root cause: the `format!` string in `tls_failure_message` (`sql_server.rs`) carried a literal run of spaces inside "(this          credential has SSL turned on)", left over from an edit that wrapped the line.

Fix: the string now wraps with a `\` line continuation exactly like `mongo.rs`'s `tls_failure_message`, so the message has single spaces. New unit test `tls_failure_message_reads_as_one_clean_sentence` in the existing `tests` module asserts no double space and the exact "(this credential has SSL turned on)" text.

Files: `src-tauri/portal-core/src/domains/database_explorer/sql_server.rs`.

Checks: NOT compiled and the new test NOT run (no cargo, by instruction: memory is tight and another cargo gate is running). The edit is a string-literal continuation plus a 4-line test; the manager's cargo gate covers it. `mongo.rs` already used a continuation; a grep for 3+ space runs inside single-line string literals under `database_explorer/` finds none left.

Worktree: `D:/projects/portal-desktop-qa-nextA`, branch `fix/qa-280-282-coder-crash-and-copy`, changes uncommitted.

## Verification

2026-12-05, mode tauri (instance 2, rpc :18422). Throwaway `postgres:16-alpine` on 127.0.0.1:55432 (no TLS), vault credentials "QA pg ssl on" (ssl true) and "QA pg ssl off" via `.claude/qa/scripts/QA-268-sql-ssl-require.mjs`.

- ssl off: `db_list_tables` ok, `select 1` returns 1 (QA-268 still holds, no regression).
- ssl on: both calls fail with the exact JSON text `Could not connect to 127.0.0.1:55432 over TLS. The server may not accept TLS (this credential has SSL turned on), or it may be unreachable.` Single spaces, checked on the raw rpc body (browser `innerText` collapses whitespace, so the rpc body is the evidence). Same text in the Database Explorer tree under "QA pg ssl on (postgres)". Shot `.claude/qa/shots/QA-281-after-tls-error-single-spaces.png`.

Result: fixed. Container removed, both QA credentials deleted (`qa-fixtures-cleanup-creds.mjs`), `fintrail-postgres` untouched. UI nit seen, not filed: the connect error in the tree sits at the bottom of the fixed-height source tree and is cut off until you scroll it.
