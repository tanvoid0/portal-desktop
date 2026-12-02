---
id: QA-268
title: Postgres and MySQL sources ignore the vault credential's ssl:true flag (TLS left to sqlx's opportunistic default)
status: needs-decision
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

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
