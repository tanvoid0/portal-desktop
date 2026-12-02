---
id: QA-267
title: A Redis vault credential whose secret is a redis:// URL and whose metadata says ssl:true is connected without TLS (flag silently dropped)
status: open
severity: major
kind: bug
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Browse a remote Redis whose vault credential says "use TLS" (`ssl: true`) and stores the connection as a
`redis://user:password@host:port/db` URL in the secret. The owner expects an encrypted connection, or a failure -
never a silent downgrade to plaintext. Same class as QA-244 (MongoDB), which is fixed; the Redis URL branch was missed.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-267-redis-url-secret-ignores-ssl-flag.mjs` (dev instance 2, QA container on
   127.0.0.1:6379 which has no TLS). It creates three vault DATABASE credentials, all pointing at the non-TLS container:
   - `QA redis ssl flag`: host/port, `ssl: true` (control)
   - `QA redis rediss url`: secret `rediss://127.0.0.1:6379` (control)
   - `QA redis url ssl flag`: secret `redis://127.0.0.1:6379`, `ssl: true` (the case)
2. It lists databases for each through `db_redis_list_databases` and opens the sidebar.

## Expected

A credential that asks for TLS never connects to a server that does not speak TLS. All three sources fail.

## Actual

The two controls fail as they should (`cannot connect to Redis (Io)` after 8 s, the TLS handshake against a plaintext
server). `QA redis url ssl flag` connects in 24 ms and lists `db0 1514 ... db15`, i.e. the connection was plaintext.

Cause (read in `src-tauri/portal-core/src/domains/database_explorer/redis.rs`, `RedisDriver::connect`): the `tls`
argument (filled from the credential's `ssl` flag by `discovery.rs::wants_tls`) is only used in the `else` branch that
builds `ConnectionAddr::TcpTls` from host/port. When the secret is a `redis://` / `rediss://` URL the whole
connection is `secret.into_connection_info()` and `tls` is never looked at. A `rediss://` URL is honoured by its
scheme; a `redis://` URL plus `ssl:true` is not upgraded and not refused.

Fix direction (the MongoDB fix in `mongo.rs::build_options` is the model): when `tls` is set and the URL does not
already ask for TLS, switch the address to TLS (or fail closed). The flag should only ever turn TLS on.

## Evidence

`.claude/qa/shots/QA-267-before-url-secret-with-ssl-true-lists-databases-in-plaintext.png` (sidebar: the `ssl:true`
source listing db0 1514 ... against a server with no TLS). Repro output:
`QA redis url ssl flag: CONNECTED and listed 16 databases (db0 = 1514 keys) in plaintext (24 ms)` /
`FAIL: URL-secret + ssl:true connects in plaintext`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-267-redis-url-secret-ignores-ssl-flag.mjs`
(remove the credentials with `node .claude/qa/scripts/dbx-creds.mjs --drop`).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
