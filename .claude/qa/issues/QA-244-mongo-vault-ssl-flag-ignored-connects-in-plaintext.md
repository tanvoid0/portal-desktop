---
id: QA-244
title: A MongoDB vault credential marked ssl:true is connected without TLS (flag silently dropped)
status: verified
severity: major
kind: bug
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Browse a remote MongoDB whose vault credential says "use TLS". The owner expects an encrypted
connection - or a failure - never a silent downgrade to plaintext.

## Steps

1. `node .claude/qa/scripts/QA-244.mjs`: creates a vault DATABASE credential `QA mongo tls flag`
   (`host 127.0.0.1, port 27017, engine mongodb, ssl: true`) in the dev instance, then lists its databases.
   The local mongod has no TLS configured, so a TLS connection cannot succeed.
2. Compare with the same server via a URI secret `mongodb://127.0.0.1:27017/?tls=true&directConnection=true`
   (source `QA mongo uri tls`): that one fails (`I/O error ... forcibly closed`), i.e. TLS is honoured
   only when it is written inside the connection-string secret.

## Expected

`ssl: true` makes the driver negotiate TLS (and fail against a non-TLS server), as it does for Redis
(`rediss` / `ssl` -> `tls`).

## Actual

The source connects and lists all databases (`admin, config, local, n8n, ...`) in plaintext.
Cause: `discovery.rs::from_vault` fills `ServerConn.tls` from `ssl:true` (comment on the field: "Redis only"),
but `commands.rs::open_mongo` calls `MongoDriver::connect(&s.host, s.port, &s.user, &secret, &s.database)`
without it, and `mongo.rs::connect` has no TLS parameter (the host/port branch builds `ClientOptions` with no `tls`).
For a TLS-only server the user instead gets the unreadable timeout dump from QA-242 and no hint why.

## Evidence

`.claude/qa/shots/QA-244-before-ssl-flag-source-connects-plaintext.png` (sidebar: the `ssl:true` source
listing databases). Repro output:
`source "QA mongo tls flag (mongodb)" (ssl: true, server has no TLS) -> connected, 6 databases listed`.

- Contrast, Redis does not have this defect (2026-12-03): a Redis vault credential with `ssl: true`, and one whose secret is `Rediss://...` (mixed case), are both connected over TLS and fail against the non-TLS QA container (`cannot connect to Redis (Io)` after 8 s) instead of silently connecting in plaintext. The error text is poor - see QA-257. Mixed-case `REDIS://` secrets connect normally.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-244.mjs`
(clean up with `node .claude/qa/scripts/mongo-fixture.mjs --drop-creds`).

## Fix

Root cause (confirmed): `ServerConn.tls` was filled from `ssl:true` but never reached the driver - `commands.rs::open_mongo` did not pass it and `MongoDriver::connect` had no TLS parameter, so the host/port branch built `ClientOptions` with no `tls`.

Fix: `s.tls` is threaded `open_mongo` -> `MongoDriver::connect(.., tls)`. New `build_options` sets `Tls::Enabled` for host/port sources and for a `mongodb://` URI that does not already enable TLS. A URI that says `tls=true` / `ssl=true` keeps its own options (e.g. `tlsAllowInvalidCertificates`); the flag only ever turns TLS on, so `ssl:true` over a URI saying `tls=false` still uses TLS (fails closed, never plaintext). On a TLS connection a connect-class failure (server selection / I/O / TLS config) on connect, list and find now reads "Could not connect to host:port over TLS. The server may not accept TLS (this credential has SSL turned on), it may be unreachable, or its certificate was rejected."; the raw driver text goes to the app log (`DbExplorer`, host:port only). Write operations (insert / replace / delete) are worded differently, because "could not connect" would be false once a write was on the wire: a connection that dies during the write (I/O error or pool cleared) reads "The connection to host:port failed during the write, so it may or may not have been applied. Check the document before trying again."; a failure to select a server at all (the TLS-mismatch shape, nothing was sent) keeps the TLS message. Plain connections keep the driver text (that is QA-242, untouched). Stale "Redis only" comment on `ServerConn.tls` updated.

Files: `src-tauri/portal-core/src/domains/database_explorer/{mongo,state}.rs`, `src-tauri/src/domains/database_explorer/commands.rs`.

Checks: unit tests `ssl_flag_turns_tls_on_and_never_off`, `tls_mismatch_gets_a_plain_message`, `a_connection_lost_during_a_write_does_not_claim_it_failed_to_connect`; read-only live test `live_ssl_flag_fails_against_a_plaintext_server` run against the local plaintext mongod on 27017 (connect + list attempt only): the source now fails with the TLS message instead of listing databases. `cargo test --lib database_explorer` 77 passed / 3 ignored (live); `cargo clippy` (portal-core all-targets, src-tauri) no warnings in database_explorer; `cargo check` ok; `pnpm check` 0 errors; `pnpm lint` exit 0. Not exercised: a real TLS-enabled mongod (none available) - the TLS handshake success path is the driver's own.

Other ids: none fully; QA-242 (raw Mongo errors) is still open for non-TLS connections.

## Verification

2026-12-03, mode tauri (dev instance 2 built from the working tree on c16a491, owner's mongod 27017 without TLS, read-only
except scratch db `portal_qa_scratch`). Result: **verified, gone.** Rerun `CDP_PORT=9223 node .claude/qa/scripts/QA-244.mjs`
(rewritten to PASS/FAIL): ALL PASS, 16/16.

- `ssl:true` vault credential (host/port, user + password): `db_mongo_list_databases` fails after 8 s with
  "Could not connect to 127.0.0.1:27017 over TLS. The server may not accept TLS (this credential has SSL turned on), it may be
  unreachable, or its certificate was rejected." No databases listed (before: all of them, in plaintext).
- `mongodb://...?tls=true&directConnection=true` URI secret: same message. `ssl:true` + URI `tls=false`: same message
  (coder's fail-closed decision, behaves as TLS). `ssl:true` + URI with no tls option: same message (flag upgrades it).
  No raw driver dump (`Kind:` / `Topology`) in any of the four.
- Plain credential without ssl (host/port, no user): still connects, 7 databases, 22 ms.
- No TLS wording for non-connect failures: duplicate `_id` insert on the plain source -> driver E11000 text; replace of a missing
  document -> "no document with that _id - nothing replaced"; neither mentions TLS.
- Write on the TLS source that cannot connect (insert into scratch db): TLS message, not "may or may not have been applied";
  the probe document did not reach the server. The "connection died during the write" wording could NOT be provoked (no TLS mongod
  available, and a plaintext mismatch ends as a server-selection error, which keeps the TLS message), so only the unit tests cover it.
- Sidebar: the source shows the TLS message in red (`QA-244-after-ssl-flag-source-fails-with-tls-message-2.png`). It takes about
  21 s to leave "Loading..." (8 s connect timeout x retries), see the note on QA-257.
- App log (`<data dir>\instance-2\logs\portal.jsonl`): `DbExplorer` lines "MongoDB TLS connection to 127.0.0.1:27017 failed: ..."
  (host:port only, raw driver text); `grep` for the three passwords used (`mongopw456`, `uripw789`, `uripw000`) and for
  `mongodb://qamongo` over the whole log: 0 hits.
- Neighbourhood: Mongo edit + Save / New document / Delete on the plain source still work (`QA-241b-mongo-edit-roundtrip.mjs`).
Not exercised: a real TLS-enabled mongod (none available), so the TLS success path is untested.
Related, filed separately: QA-267 (Redis `redis://` URL secret + `ssl:true` still plaintext), QA-268 (Postgres / MySQL, code-read-only).
