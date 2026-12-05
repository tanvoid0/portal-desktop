---
id: QA-268
title: Postgres and MySQL sources ignore the vault credential's ssl:true flag (TLS left to sqlx's opportunistic default)
status: verified
severity: minor
kind: bug
area: database/sql
mode: tauri
found: 2026-12-03
---

CODE-READ-ONLY. Not reproduced live: the only Postgres reachable from this machine belongs to the owner, and the QA
rules forbid connecting to it. Filed from code evidence so the owner can decide; the lead should not read this as a
verified defect.

## Use case

A vault DATABASE credential for a remote Postgres / MySQL with "SSL" ticked. The owner expects the explorer to
require TLS - as it now does for MongoDB (QA-244) - or to fail.

## Steps

1. Read `src-tauri/portal-core/src/domains/database_explorer/state.rs`: the doc comment on `ServerConn.tls` says
   "Read by the MongoDB and Redis drivers; the SQL drivers leave TLS to sqlx's defaults."
2. Read `sql_server.rs::pg_pool` and `my_pool`: they build `PgConnectOptions` / `MySqlConnectOptions` with host, port,
   user, password, database and never call `.ssl_mode(...)`.
3. `discovery.rs::from_vault` fills `ServerConn.tls` from the credential's `ssl: true`, so the information is there.

## Expected

A credential with `ssl: true` makes the SQL connection require TLS (sqlx `PgSslMode::Require` / `MySqlSslMode::Required`,
or a verifying mode), and fail with a clear message against a server that has none.

## Actual (from the code)

The flag is dropped. sqlx's default mode (`Prefer` for Postgres, `Preferred` for MySQL) negotiates TLS when the server
offers it and silently continues in plaintext when it does not, so a credential marked SSL can end up unencrypted
with no sign in the UI. A server that offers TLS is still reached over TLS, so the gap shows up only against a server
without TLS or under a downgrade.

## Why needs-decision

The comment on the field documents leaving TLS to sqlx as a choice, and the right strictness is a product call:
`Require` does not verify the certificate; verifying modes need a CA path the credential does not carry; and some
self-signed local servers would start failing. The owner decides whether `ssl:true` should mean Require, a verifying
mode, or stay advisory (and then the credential form should not offer the tick for SQL engines).

## Evidence

No screenshot (no live repro). References: `state.rs` (the `tls` field doc), `sql_server.rs` `pg_pool` / `my_pool`,
`discovery.rs::wants_tls`. Related and fixed: QA-244 (MongoDB). Related and open: QA-267 (Redis URL secrets).

## Repro

Manual, code reading only (steps above). To test live later: a throwaway Postgres container started with TLS disabled
(the default image) and a vault credential `ssl: true` pointing at it - it should fail, today it would connect.

**Owner decision (2026-12-04):** `ssl:true` means Require for Postgres and MySQL. The connection fails closed with a clear message against a server without TLS, matching MongoDB (QA-244). Certificate verification is not part of this change.

## Fix

Root cause: `ServerConn.tls` never reached the SQL driver. `commands.rs` (`SqlServerDriver::new`) dropped it and `sql_server.rs` `pg_pool` / `my_pool` never set an ssl mode, so sqlx's opportunistic default applied.

Fix (owner decision: `ssl:true` = Require, no certificate verification): `SqlServerDriver` takes a `tls` flag; `pg_options()` sets `PgSslMode::Require` and `my_options()` sets `MySqlSslMode::Required` when it is on. A credential without ssl keeps the sqlx default (Prefer / Preferred), unchanged. A TLS-related connect failure with tls on returns "Could not connect to host:port over TLS. The server may not accept TLS (this credential has SSL turned on), or it may be unreachable.", with the raw error in the app log (same style as MongoDB, QA-244). Updated the `tls` doc comment in `state.rs`.

Files (worktree D:/projects/portal-desktop-qa-tls, branch fix/qa-268-sql-ssl-require, uncommitted): `src-tauri/portal-core/src/domains/database_explorer/sql_server.rs`, `state.rs`, `src-tauri/src/domains/database_explorer/commands.rs`.

Checks: `cargo test --lib database_explorer` 87 passed (2 new tests: options carry Require/Required when tls, Prefer/Preferred otherwise; plain message only when tls is on); `cargo check --all-targets` (portal-core) and `cargo check` (src-tauri) clean; clippy shows no warnings in the changed files. Not proven without a live server: actual failure against a plaintext Postgres/MySQL (the real sqlx error wording that `is_tls_refusal` matches, "tls"/"ssl"). Live repro: Postgres container without TLS plus a credential with ssl true should fail with the message above.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Throwaway `portal-qa-pg` (postgres:16-alpine, no TLS, 127.0.0.1:55432) and two vault credentials in instance 2 (`QA pg ssl on` ssl:true, `QA pg ssl off`). ssl off: `select 1` works. ssl on: list tables and query both fail with "Could not connect to 127.0.0.1:55432 over TLS. The server may not accept TLS (this credential has SSL turned on), or it may be unreachable." and the Database page shows the same under the source. Repro: `.claude/qa/scripts/QA-268-sql-ssl-require.mjs`. Shot: `QA-268-after-tls-error.png`. The message has a run of spaces, filed as QA-281. A successful TLS connection was not covered (no TLS database available).
