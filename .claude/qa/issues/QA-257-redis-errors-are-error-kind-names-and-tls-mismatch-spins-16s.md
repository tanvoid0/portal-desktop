---
id: QA-257
title: Redis connect and write errors are Rust ErrorKind names ("cannot connect to Redis (Io)"), a TLS mismatch spins "Loading..." for 16 s, and the app log does not say which source failed
status: open
severity: minor
kind: ux
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

A Redis source does not connect (host down, wrong port, TLS on one side only, wrong password, bad database index).
The owner wants to read what is wrong, and to find the failing source in the app log (`/logs`).

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-257.mjs` (creates four `QA redis ...` vault credentials; the QA container
   has no TLS and no password).

## Expected

An actionable sentence per cause: "connection refused (127.0.0.1:27999)", "server did not speak TLS - is `ssl`/`rediss://`
correct?", "wrong password / user", "database 99 does not exist (this server has 16)". The log line names the source.
No password is shown or logged - that part is already right (grepped the app log for every password used: 0 hits).

## Actual

`redis.rs::connect` maps every failure to `format!("cannot connect to Redis ({:?})", e.kind())`:

| case                                            | time   | text shown in the sidebar                              |
| ----------------------------------------------- | ------ | ------------------------------------------------------ |
| port closed (`:27999`)                          | 2.1 s  | `cannot connect to Redis (Io)`                         |
| `ssl: true` / `Rediss://` against a non-TLS server | 8.0 s per attempt, 15.9 s in the UI (react-query `retry: 1`) | `cannot connect to Redis (Io)` - identical to "port closed" |
| wrong password                                  | 0.0 s  | `cannot connect to Redis (AuthenticationFailed)`       |
| logical db 99 (RPC)                             | -      | `cannot connect to Redis (Server(ResponseError))`      |
| TTL box `99999999999999999999` (RPC body)       | -      | `db_redis_write: bad argument `write`: invalid type: floating point `1e+20`, expected u64` (serde text in a toast) |
| TTL box `9223372036854775`                      | -      | `ResponseError: invalid expire time in 'set' command`  |

The TLS case is the one the review fix (7414368) added: it does select TLS (it does not silently fall back to plaintext,
unlike Mongo in QA-244), but the user cannot tell that from "(Io)", and the sidebar says only `Loading...` for 16 s first.
The app log has the same text and no source id, host or port
(`db_redis_list_databases failed: cannot connect to Redis (Io)` four times in a row for four different sources).
Related to, but not the same cause as, QA-242 (Mongo driver dumps) and QA-252 (no Retry on a failed source).

## Evidence

`.claude/qa/shots/QA-257-before-tls-mismatch-reads-cannot-connect-io.png`; repro output rows 1-5.

- Also affects MongoDB (2026-12-03 verify round, after QA-244): a TLS-flagged source against a plaintext mongod now says the right thing, but the sidebar sits on
  "Loading..." for about 21 s (8 s connect timeout x retries) before the message shows; `QA-244.mjs` prints `sidebar left "Loading..." after 21 s`.
  Also: a Redis `redis://` URL secret with `ssl:true` is not a TLS mismatch at all, it connects in plaintext (QA-267).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-257.mjs` (clean up with `node .claude/qa/scripts/redis-creds.mjs --drop`).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
