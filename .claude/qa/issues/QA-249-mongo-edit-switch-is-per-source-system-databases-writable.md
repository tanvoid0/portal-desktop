---
id: QA-249
title: One "Enable editing" switch makes every database on the Mongo server writable, including admin, config and local
status: verified
severity: minor
kind: ux
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Turn editing on to fix one document, in one database, then leave it on while browsing around.

## Steps

1. `node .claude/qa/scripts/QA-249.mjs` (read-only: sets the switch in memory, opens `admin.system.version`
   and `local.startup_log`, only counts the buttons, writes nothing, switches editing off again).

## Expected / why this needs a call

Not a clear defect - the edit gate is documented as per source (`require_editable`, in-memory, resets every
launch) and backend refusal when the switch is off works (verified: insert / replace / delete over RPC all return
`editing is disabled for this source - enable it first`). But the switch's scope is the whole server, so once it is
on, **New document / Save / Delete render for system databases** as well (`admin.system.version`,
`local.startup_log`), with the same single confirm dialog as for a scratch collection. Questions for the owner:
should system databases (`admin`, `config`, `local`) and `system.*` collections stay read-only even when editing
is on, or ask for a stronger confirmation? Should the switch be scoped to a database? Should the toggle label
name the scope ("Enable editing on this server")?

## Actual

Observed: `admin.system.version: {"New document":1,"Save":1,"Delete":1}`, same for `local.startup_log`.
(Not exercised: any write to a real database. All write tests ran in `portal_qa_scratch` only.)
Related positives checked: Cancel and Esc do nothing; double-clicking Confirm performs exactly one insert;
switching editing off while a document is open hides Save / New and the textarea stays readonly.

## Evidence

`.claude/qa/shots/QA-249-before-edit-controls-on-system-database.png`.

- Also affects Redis (2026-12-03): one switch per source makes all sixteen logical databases writable (the same toggle enabled `New key`/Save/Delete on db0, db4, db5, db6, db9), and it is in-memory per source id, reset on relaunch. Backend gate is correct: with editing off `db_redis_preview`/`db_redis_write` answer `editing is disabled for this source - enable it first` over RPC (set, del, and preview), nothing is written.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-249.mjs`

**Owner decision (2026-12-04):** a per-database switch. Editing is enabled per database, on Mongo and on Redis. `admin`, `config`, `local` and `system.*` stay read-only unless the user turns them on separately.

## Fix

Root cause: the edit gate was one in-memory flag per source id (`DbExplorerState::is_editable`, state.rs; `require_editable` in commands.rs), so every Mongo database and every Redis db shared it.

Now scoped per database. `DbExplorerState` keeps (source id, scope) pairs: a Mongo database name, a Redis index, or `<db>/system.*`. `require_mongo_write` (db on, and a `system.*` collection also needs `<db>/system.*`) gates db_mongo_insert/replace/delete; `require_redis_write` gates db_redis_preview/db_redis_write (preview now takes `db_index`). `db_set_editable` takes an optional `scope`; Mongo/Redis require it, SQL sources keep the whole-source switch. admin/config/local are just databases that start off, so they need their own switch. Refusals: "editing is disabled for database 'X' - enable it first" / "...for dbN..." / "...for system collections in 'X'...". Still in memory, reset on relaunch.

UI: new EditScopeSwitch.svelte ("Enable editing for database X" / "db4" / "system collections in X"), shown in MongoPane and RedisPane; the per-source switch in SourceNode now shows for SQL sources only. New document / Insert / Save / Delete render only when the selected database (and, for system.*, its system switch) is on. `DbSource.editableScopes` added (types.rs + generated DbSource.ts).

Files: portal-core/.../database_explorer/state.rs, types.rs; src-tauri/src/domains/database_explorer/commands.rs; src/lib/domains/database/{api/databaseApi.ts, utils/editScope.ts, components/EditScopeSwitch.svelte, MongoPane.svelte, RedisPane.svelte, SourceNode.svelte, generated/DbSource.ts}; src/routes/database/+page.svelte. redis.rs not touched.

Checks: cargo test --lib database_explorer (89 passed, 4 new gate tests in state.rs); cargo check in src-tauri; pnpm check 0 errors / 120 warnings; prettier and eslint on changed files clean (0 errors). Not rerun against the live app (QA-249.mjs needs updating: it toggles the source-level switch).

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Mongo (source sdk:mongodb; only `portal_qa_scratch` written), `.claude/qa/scripts/QA-249.mjs` (now per database): all switches off on admin.system.version, 0 write controls; admin on and system collections off, 0; both on, New document, Save and Delete 1 each; local.startup_log with local off, 0; scratch database on, controls render. The pane shows two switches ("Enable editing for database admin", "Enable editing for system collections in admin"). Redis (`QA-249-redis-per-db.mjs`): per-db switch "Enable editing for db6"; db6 had Save and New key, db0 (own switch off) had 0 of both. Shots: `QA-249-after-all-off-admin-system.png`, `QA-249-after-admin-on-system-off.png`, `QA-249-after-admin-and-system-on.png`, `QA-249-after-local-off.png`, `QA-249-after-scratch-db-on.png`, `QA-249-after-redis-db6-on.png`, `QA-249-after-redis-db0-still-readonly.png`. Not exercised: the RPC-level refusal of a `db_redis_write` to an off db (a probe failed on body shape, nothing written).
