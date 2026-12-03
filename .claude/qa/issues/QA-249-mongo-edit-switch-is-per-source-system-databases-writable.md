---
id: QA-249
title: One "Enable editing" switch makes every database on the Mongo server writable, including admin, config and local
status: needs-decision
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

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
