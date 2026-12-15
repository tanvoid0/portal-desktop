---
id: QA-247
title: Query tab with a MongoDB collection selected silently runs SQL against a different source (Portal's own SQLite) and never says which
status: verified
severity: minor
kind: ux
area: database
mode: tauri
found: 2026-12-03
---

## Use case

The commit says the Query tab "stays reachable" for a Mongo source. A user who has a Mongo collection
open and clicks Query expects to query that collection, or to be told this tab is SQL only.

## Steps

1. `node .claude/qa/scripts/QA-247.mjs`: select `portal_qa_scratch.qa_docs`, open Query, run
   `SELECT name FROM sqlite_master LIMIT 3`. By hand: same; then run `db.qa_docs.find({})`.

## Expected

The tab states what it runs against ("SQL - Portal (this app)") and that Mongo / Redis sources do not take
queries, or offers a source picker; the sidebar selection should not suggest otherwise.

## Actual

`+page.svelte` falls back to the first SQL source when the selection is not SQL (`querySourceId`).
The tab shows only a textarea and Run. `SELECT ...` returns Portal's own table names (`frameworks`,
`sqlite_sequence`, `package_managers`) while `qa_docs` is still highlighted in the sidebar - the result looks like
it came from Mongo. A Mongo-shell query fails with `Query failed: Error: near "db": syntax error in
db.qa_docs.find({}) at offset 0`, which blames the user's syntax rather than the source. (By the code, with
no SQL source at all Run would just stay disabled with no explanation; not exercised.)

## Evidence

`.claude/qa/shots/QA-247-before-query-tab-runs-on-unnamed-sqlite-source.png`; repro output
`names the source it ran against? NO - nothing says which database ran this`.

- Also affects Redis (2026-12-03): with a Redis db selected, Query ran `SELECT name FROM sqlite_master LIMIT 2` against Portal's own SQLite and answered `frameworks, sqlite_sequence`; `GET qa:string:plain` failed with `near "GET": syntax error` (blames the user's syntax). Shot `.claude/qa/shots/QA-247-also-redis-query-tab-runs-sql-on-sqlite.png`; `redis-also-affects.mjs`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-247.mjs`

## Fix

Commit `b8a14473`: `querySource.ts` (with `querySource.test.ts`), `SourceNode.svelte` and `routes/database/+page.svelte`. The Query tab now names the source it runs on. With a Mongo source selected it says that source takes no queries and which source runs instead.

Checks (whole batch): `pnpm check` 0 errors and 0 warnings; `pnpm lint` passed; `cargo clippy --all-targets -- -D warnings` clean in `portal-core`.

## Verification

2026-12-15, browser UI on `localhost:1420` against the dev daemon on 18421 (not the real window), by `qa-tester` in the batch-3 session. That session could not edit `.claude/` (a hook refuses it), so the lead wrote this section from its report; the tester notes themselves were not re-read.

- Verified on Mongo: the Query tab names its source; for a Mongo selection it says that source takes no queries and which source runs instead.
- Not testable: the Redis half, because no Redis server is running.
