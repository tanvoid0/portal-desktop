---
id: QA-269
title: Opening a Redis key (and the compare read inside Save / Delete) shows the raw 'Pipeline failures: [(Index 0, error: "NOAUTH" ...)]' dump when authentication is required
status: verified
severity: minor
kind: bug
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

The Redis server starts requiring a password (or the password is changed) while the pane is open on a key list,
or the owner reconnects after that. QA-256 made scan / list / write say what to do ("the default credentials didn't
work ... save the real username/password as a vault credential", or the vault-credential wordings).

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-269-noauth-pipeline-get.mjs`. By hand: open a Redis source (Docker
   discovered, default credentials) -> db0 -> open `qa:string:plain`; then
   `docker exec portal-qa-redis redis-cli config set requirepass secretpw`; click another key in the list.
   (Reset: `docker exec portal-qa-redis redis-cli -a secretpw --no-auth-warning config set requirepass ""`.)

## Expected

The same wording as the scan path: "Redis requires authentication - the default credentials didn't work ...".
The QA-256 Fix says "The same mapping serves scan / get / write".

## Actual

The pane shows "Could not load key" with
`Pipeline failures: [(Index 0, error: "NOAUTH": Authentication required.), (Index 1, error: "NOAUTH": Authentication required.)]`.
Same through RPC: `db_redis_get` -> `{"error":"Pipeline failures: [(Index 0, error: \"NOAUTH\": ...), ...]"}`, and the
app log line `Redis get key failed for portal-qa-redis (Docker) (docker:...)` carries the same dump.

Cause (read in `redis.rs`): `load()` starts with `redis::pipe().cmd("TYPE").cmd("TTL")`; a failed pipeline comes
back as one error of kind "pipeline failures" without the server error code, so `classify()` returns `Other` and
`describe()` falls through to `e.to_string()`. Anything that reads through `load()` is affected: `get`, and the compare
read of a guarded edit / delete (after its `WATCH`, which is a single command and is worded correctly). The key-ACL
case is fine: a user limited to `~qa:allowed:*` opening `qa:string:plain` gets "The Redis user is not allowed to run
this command: ACL permission denied (NOPERM)".

## Evidence

`.claude/qa/shots/QA-269-before-open-key-after-requirepass-raw-pipeline-noauth.png`; repro prints
`pane: ... Could not load key | Pipeline failures: [(Index 0, error: "NOAUTH": Authentication required.), ...] | Retry`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-269-noauth-pipeline-get.mjs` (resets requirepass in a `finally`).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

Root cause: `load()` (redis.rs, the TYPE+TTL pipeline) fails as one "pipeline failure" error whose `code()` is None and `kind()` is Extension, so `classify()` returned Other and `describe()` printed the driver dump. Fix: new `unpack()` in redis.rs, used by `classify()` and `describe()`, takes the first server error out of a pipeline error and classifies / words that. `get` and the compare read of Save/Delete both go through `load()`, so both now give the QA-256 wording; non-auth pipeline failures show the server's own text, not the dump.
Files (branch fix/qa-269-270-redis-auth-ttl, worktree D:/projects/portal-desktop-qa-redis, uncommitted): src-tauri/portal-core/src/domains/database_explorer/redis.rs.
Checks: `cargo test --lib database_explorer` 88 passed (new: an_unauthenticated_get_and_compare_read_are_worded_not_dumped, a scripted server answering NOAUTH; describe_leaves_errors_that_are_not_server_errors_alone). Not run against a live Redis. No frontend change.
Also covers QA-270: no (separate fix, same file).

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Throwaway `portal-qa-redis` (redis:7-alpine, 127.0.0.1:6379). `QA-269-noauth-pipeline-get.mjs` PASS: after `config set requirepass`, opening a key shows "Redis requires authentication - the default credentials didn't work, so this is a real password ... Save the real username/password as a vault credential ..." with Retry; RPC `db_redis_get` returns the same text; no NOAUTH or Pipeline dump. Shot: `QA-269-after-open-key-hint-not-raw.png`.
