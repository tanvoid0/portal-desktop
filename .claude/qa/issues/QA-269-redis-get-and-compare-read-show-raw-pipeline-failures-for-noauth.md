---
id: QA-269
title: Opening a Redis key (and the compare read inside Save / Delete) shows the raw 'Pipeline failures: [(Index 0, error: "NOAUTH" ...)]' dump when authentication is required
status: open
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

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
