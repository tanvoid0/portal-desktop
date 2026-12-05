---
id: QA-267
title: A Redis vault credential whose secret is a redis:// URL and whose metadata says ssl:true is connected without TLS (flag silently dropped)
status: verified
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

Root cause (confirmed): in `RedisDriver::connect` the `tls` argument was only read in the host/port branch; a
`redis://` URL secret went straight to `into_connection_info()` and kept its plaintext `Tcp` address.

Fix: the URL branch now goes through `url_info(secret, tls)`. With `tls` set, a plaintext `Tcp(host, port)` address is
switched to `TcpTls { insecure: false }` through redis-rs's own `ConnectionInfo::set_addr` (no string rewriting), so
userinfo, db, `?protocol=` and everything else the URL parsed to are untouched and the scheme is matched
case-insensitively (the URL parser lowercases it: `REDIS://`, `Redis://` upgrade too). An address that is already TLS
(`rediss://`) is left as written, `ssl:false` + `redis://` is still plaintext, host/port is unchanged. The flag never
sets `insecure`: only a `rediss://...#insecure` URL has it, and it keeps it. A `#insecure` on a `redis://` URL is
ignored by redis-rs, so on upgrade it yields verified TLS, not skipped verification. Any other address kind (unix
socket, unreachable from these schemes) is refused rather than connected without TLS. The handshake failure is the
existing `connect_error` text, the same as the host/port TLS branch (`cannot connect to Redis (Io)`, QA-257 untouched),
and is logged by `log_redis` with the source label only; the URL and password are never echoed or logged (the parse
error stays the generic "invalid Redis connection string"). `bad` moved from inside `connect` to module level so
`url_info` shares it.

Files: `src-tauri/portal-core/src/domains/database_explorer/redis.rs` only (backend only; no wire/generated change).

Tests (database_explorer 77 -> 85 pass, +1 ignored live): `ssl_flag_upgrades_a_redis_url_to_verified_tls_in_any_case`,
`a_rediss_url_is_left_as_written_flag_or_not`, `insecure_comes_only_from_a_rediss_url_that_says_so`,
`the_upgrade_keeps_userinfo_db_and_query`, `an_unparsable_url_is_a_generic_error_that_never_echoes_it`,
`a_unix_socket_address_is_refused_when_tls_is_asked_for`, `a_redis_url_without_the_flag_still_connects_in_plaintext`,
and `ssl_flag_over_a_redis_url_attempts_tls_and_fails_against_a_plaintext_server` (real driver vs the scripted RESP
server, which now logs `<non-RESP 16>` when its first byte is not `*`: asserts the connect fails, the server only ever
saw 0x16 TLS handshakes and no RESP, and the error equals the host/port TLS branch's). Both TLS tests fail on the old
code (checked by temporarily disabling the upgrade). Ignored live test:
`live_redis_url_with_ssl_flag_never_connects_in_plaintext` (`PORTAL_TEST_REDIS_URL=redis://host:port` of a Redis
without TLS: a flag-less connect works as the control, `tls = true` must fail).

Checks: `cargo test --lib database_explorer` (portal-core) 85 passed / 0 failed / 4 ignored; `cargo clippy
--all-targets` (portal-core) no warnings in `database_explorer`; `cargo check` (src-tauri) OK. Frontend untouched, so
no `pnpm check` / `pnpm lint`.

Lead check (2026-12-03, not the qa-tester): the ignored live test was run against a real `redis:7-alpine` container
with no TLS (`PORTAL_TEST_REDIS_URL=redis://127.0.0.1:6379`): the flag-less control connected, and the `tls = true`
connect failed with `cannot connect to Redis` after the 8 s connect timeout (the server never answers a TLS
handshake), i.e. it was not served in plaintext. The container was removed afterwards. The lead also re-ran the gates
in the worktree: 85 passed / 0 failed / 4 ignored, no clippy warnings in `database_explorer`, `cargo check` OK.

NOT verified live: the `.mjs` repro (needs the app built and running, so it is left to the qa-tester), and a successful
TLS connection through the URL branch (no TLS-enabled Redis was available; the earlier Database Explorer round also
listed "a real TLS server" as not covered live). Other ids covered: none (QA-257 error wording and QA-242 deliberately left as is). Portal MCP: no impact.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from main d5b9f70, CDP 9223, vite 1420 for the compiled devUrl, daemon 18422; plaintext `redis:7-alpine` container on 127.0.0.1:6379). Reran `CDP_PORT=9223 node .claude/qa/scripts/QA-267-redis-url-secret-ignores-ssl-flag.mjs`: all three TLS sources (`ssl:true` host/port, `rediss://` secret, `redis://` secret + `ssl:true`) now fail with `cannot connect to Redis (Io)` after ~8 s; `ALL PASS`, no console errors. Control: a credential with a `redis://` URL and no ssl flag still connects and lists 16 databases, so the failure is the TLS upgrade and not an unreachable server. The URL and password are not in the error text. Not covered: a successful TLS connection (no TLS Redis available). Shot: `.claude/qa/shots/QA-267-after-url-secret-with-ssl-true-refused.png` (copy of the script's own shot, saved as `...before-...-2.png` by the script). QA credentials dropped; container removed at the end of the sweep.

