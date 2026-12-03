---
id: QA-256
title: Redis source tree swallows INFO/CONFIG failures - a restricted ACL user shows "db0 0" with every other DB missing, and a password-protected server looks healthy until you click
status: verified
severity: major
kind: bug
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Open a Redis source that is not wide-open: a managed Redis / ACL user without `@dangerous` (INFO and CONFIG are
`@dangerous`), or a local container started with `requirepass` (the Docker / SDK discovery paths assume "no auth").
The owner expects to see the real databases and key counts, or a clear message about what is wrong.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-256.mjs` - creates ACL user `qadanger` (`+@all -@dangerous`) and a vault
   credential for it, then (separately) sets `requirepass` on the QA container (reset in a `finally`).
2. Look at the sidebar entry of each source and click `db0`.

## Expected

- ACL user: real key counts, or an honest "counts unavailable" next to db0 (not `0`), and a way to open db1..db15
  (the user can `SELECT` them; only INFO/CONFIG are denied).
- Server needing a password: a message at the source that the default (empty) credentials failed and that a vault
  credential is needed - the Postgres source next to it already says "the default credentials didn't work... Save the
  real username/password as a vault credential".

## Actual

- ACL user: sidebar shows `db0  0` only. Clicking db0 lists 500 keys (first page of 1,513) - the count lies.
  db1..db15 (db1 has 1 key, db2 1,000,000, ...) cannot be reached at all.
- `requirepass` set, discovered Docker source (empty password): sidebar shows a normal `db0  0` (`INFO` fails with
  NOAUTH and is swallowed), the source looks healthy. Only after clicking db0 does the pane show
  `Scan failed - Error: "NOAUTH": Authentication required.` (raw error, quotes and all, no hint what to do).
  Same through RPC: `db_redis_list_databases` returns `1 dbs` and `db_redis_scan` returns the NOAUTH error.
- Cause: `redis.rs::list_databases` does `.query_async(..).await.ok().unwrap_or_default()` for `INFO keyspace` and
  `.ok()` for `CONFIG GET databases`, so every error (auth, timeout, network) becomes "empty keyspace";
  `db_list(None, {})` then returns just `db0` with 0 keys. The commit message says this is intentional for the ACL
  case ("still list the source and db0") - that part works, the side effects above are the problem.
- The app also issues `CONFIG GET databases` on every tree load (invisible in MONITOR because Redis does not log ADMIN
  commands; `INFO commandstats` shows `cmdstat_config|get`), and that CONFIG is what the lead's safety list calls out
  - it is read-only and tolerated, but ACL-restricted servers log the denial each time.

## Evidence

`.claude/qa/shots/QA-256-before-acl-user-db0-shows-0-keys-but-lists-keys.png`,
`.claude/qa/shots/QA-256-before-noauth-source-looks-healthy-then-raw-error.png`
(and the earlier `QA-ACL-before-db0-shows-0-keys-but-lists-keys.png`, `QA-NOAUTH-before-protected-redis-shows-healthy-db0-then-raw-error.png`).
Repro prints `ACL source in the sidebar: ... | db0 | 0` / `clicking db0 lists 500 key rows`, and
`Docker source in the sidebar: ... db0 | 0` / `Scan failed | Error: "NOAUTH": Authentication required.`

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-256.mjs`
(remove the credential with `node .claude/qa/scripts/redis-creds.mjs --drop`).

## Fix

Root cause (confirmed): `list_databases` did `.ok().unwrap_or_default()` on `INFO keyspace` and `.ok()` on `CONFIG GET databases`, so auth, ACL, timeout and network errors all became "empty keyspace" (`db0 0`).

Fix: failures are now classified (`classify`, from the parsed reply: NOAUTH / WRONGPASS / AuthenticationFailed = auth; NOPERM and `ERR unknown command` = refused; everything else = other):
- (a) auth failure -> the source fails visibly, and the wording follows where the credentials came from (`CredOrigin`, passed from `open_redis` to `RedisDriver::connect`; the driver keeps `origin` + whether the connection settings carry a password, so no secret is kept):
  - discovered (SDK / Docker default credentials): the Postgres wording, now one shared const (`DEFAULT_CREDS_HINT` in `sql_server.rs`, reused): "Redis requires authentication - the default credentials didn't work, so this is a real password, not a down service. Save the real username/password as a vault credential for this connection."
  - vault credential or URL secret that has a password and is rejected: "Redis rejected the saved username/password - check the credential saved in the vault for this connection."
  - vault credential or URL secret with NO password while the server requires one: "This vault credential has no password, but the Redis server requires one - add the password to the credential saved in the vault for this connection."
  The same mapping serves scan / get / write and the connect step, so the raw `"NOAUTH": Authentication required.` is gone from the scan path too. A db index that fails at connect time: redis-rs reports a refused `SELECT` as "refused to switch database" and drops the error code, so the server's detail text decides: "authentication required" / "invalid username-password" -> the auth wording above; anything else (index out of range, ACL `-select`) -> "Database N is not available on this server - it may have fewer databases, or this user may not run SELECT (<server detail>)." instead of the old generic "cannot connect to Redis (...)"; it is shown on screen (pane error / sidebar) and logged like every other Redis failure.
- (b) NOPERM / disabled INFO or CONFIG -> the source is listed, counts are unknown, not 0: `RedisDb.keys` is `Option<u64>` (`number | null` in TS, regenerated), `SourceNode` shows "-" per db plus a line "Key counts unavailable: this user may not run INFO. A database listed here may be empty, or may not exist on this server." (corrected: when CONFIG is denied the 16 databases are only Redis's default, not a known list, so the earlier "Databases may be empty." overclaimed). If CONFIG is also denied, db0..db15 are listed (Redis default of 16); selecting an empty one shows "No keys", selecting one that does not exist shows the "Database N is not available on this server" error above. If only CONFIG is denied but INFO works, the previous behaviour stays (db0 plus every non-empty db, real counts).
- (c) network error / timeout -> the error is returned and shown in the sidebar (red), not a healthy source.
- Logging: every failed Redis list / scan / get / write is logged (`log_warn!`, context `DbExplorer`, "Redis <op> failed for <label> (<source id>): <error>"). `invokeClient` already logs a rejected invoke at WARN as "<endpoint> failed: <message>", but without the source label / id, so the backend line stays and says which source it was. A degraded listing logs which command was refused, once per source per process (the sidebar refetches, so it used to repeat). Error texts carry no credentials.

Files: `src-tauri/portal-core/src/domains/database_explorer/{redis,types,sql_server}.rs`, `src-tauri/src/domains/database_explorer/commands.rs`, `src/lib/domains/database/components/{SourceNode,RedisPane}.svelte`, `src/lib/domains/database/generated/RedisDb.ts`.

Checks: unit tests for classification (built from real redis-rs error values), message text, `db_list` (unknown vs 0, 16 default, clamps), and driver-over-socket tests against a scripted RESP server: NOAUTH on INFO and on SCAN -> hint and no "NOAUTH" text; NOPERM on INFO+CONFIG -> 16 dbs, all counts `None`, two degraded notes; INFO ok + CONFIG disabled -> `[(0, Some(3))]`; connection dropped on INFO -> error. After review, also: the three auth wordings (discovered / vault with password / vault without password, both through `connect_error` and over the socket on INFO and SCAN), a refused `SELECT` (server text "ERR DB index is out of range" -> "Database 5 is not available on this server ...", `NOAUTH` at SELECT -> the auth wording). `cargo test --lib database_explorer` 77 passed / 3 ignored; clippy (portal-core all-targets) no warnings in database_explorer, `cargo check` (src-tauri) ok, `pnpm check` 0 errors, `pnpm lint` exit 0 (the log-once-per-source helper in `commands.rs` is not unit tested). Not exercised without a live server: the real `requirepass` container and the `qadanger` ACL user (rerun `QA-256.mjs`).

Other ids: QA-257 overlap - the auth/NOPERM texts are fixed, but other error text (error-kind names such as "cannot connect to Redis (Io)", the TLS mismatch 16 s spin) is untouched.

## Verification

2026-12-03, mode tauri (dev instance 2 built from the working tree on c16a491; QA Redis 7.4 container; a second 2-database container on
6380 for (d)). Result: **verified, the reported symptoms are gone.** One reachable leftover, filed as QA-269: opening a KEY after auth became
required still shows the raw redis-rs `Pipeline failures: [(Index 0, error: "NOAUTH" ...)]` text (get / compare-read use a pipeline that `classify()`
does not see), which contradicts the Fix note "the same mapping serves scan / get / write"; scan, list and write are worded correctly.
Rerun `CDP_PORT=9223 node .claude/qa/scripts/QA-256.mjs` (rewritten to PASS/FAIL, phases 1-3) plus `QA-255h.mjs`, `QA-256b-config-only-denied.mjs`:
all PASS except the `get` check that became QA-269.

(g) Healthy source: db0 1514, db1 1, db2..db15 0. Counts follow writes: create a key in db2 -> db2 = 1; delete it -> db2 = 0.
(c) ACL user `qadanger` (`+@all -@dangerous`): source listed, db0..db15 each with "-" (em dash), note "Key counts unavailable: this user may not run INFO.
A database listed here may be empty, or may not exist on this server."; db0 lists keys (500 rows, no "0" claim); db1 shows `qa:db1:key`; an empty
db shows "No keys.". Shots `QA-256-after-acl-user-unknown-counts-and-note.png`, `QA-256-after-acl-user-empty-db-no-keys.png`. Only CONFIG denied
(`qanocfg`): real counts, db0 + non-empty dbs (db0 1514, db1 1), no nulls.
(a) `requirepass` set, Docker-discovered source (default creds): the source fails visibly in the sidebar with "Redis requires authentication - the
default credentials didn't work, so this is a real password, not a down service. Save the real username/password as a vault credential for this
connection."; no `NOAUTH`, no `db0 0`. Same text from `db_redis_scan`, `db_redis_write`, and a db5 scan (auth wording, not "database not available").
Shot `QA-256-after-requirepass-docker-source-hint.png`.
(b) Vault credential WRONG password (against requirepass and against a server with none): "Redis rejected the saved username/password - check the
credential saved in the vault for this connection."; BLANK password against requirepass, and a `redis://host:port` URL secret with no password:
"This vault credential has no password, but the Redis server requires one - add the password to the credential saved in the vault for this connection.";
CORRECT password: works, counts shown, db0 lists keys; ACL user with its own password still works. A blank-password credential against a server with no
password connects (nothing to reject). Shot `QA-256-after-requirepass-vault-credential-wordings.png`.
(d) Server with `--databases 2` (`portal-qa-redis-small` on 6380) via a restricted user: db0..db15 listed; selecting db5 -> "Database 5 is not available
on this server - it may have fewer databases, or this user may not run SELECT (DB index is out of range)." with Retry; db1 shows "No keys."; logged
(`Redis scan failed for QA redis small acl ...`). User with `-select` (`qanosel`): db1 -> "Database 1 is not available ... may not run SELECT
(User qanosel has no permissions to run the 'select' command)."; db0 still works. Shot `QA-256-after-db5-not-available-on-2-db-server.png`.
(e) Credential pointing at a closed port: sidebar error "cannot connect to Redis (Io)" (error-kind wording is QA-257), logged with the source label.
(f) App log: `DbExplorer` WARN lines `Redis list databases failed for <label> (<id>): ...`, `Redis scan failed ...`, `Redis write failed ...`. The degraded-listing notes
("INFO keyspace refused, ..." and "CONFIG GET databases refused, ...") appear exactly once per source over the whole process despite dozens of sidebar
refetches/reloads (acl user: 1+1, small server: 1+1). `grep -c` of every password used (`qapass`, `secretpw`, `not-the-password`, `unused-pw`) over the whole
log: 0. Hard failures (wrong password, unreachable) are logged on every refetch, not once; harmless but noisy.
Not checked: a real Redis < 6, TLS, a screen reader. A misnamed kept shot, `QA-256-before-acl-key-pattern-raw-pipeline-failures.png`, actually shows the correct
NOPERM wording for a key-restricted user (the raw dump did not occur there); it cannot be deleted per the board rules.
