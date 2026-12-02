---
id: QA-246
title: A MongoDB database with many collections has no filter and the Mongo source cannot be collapsed - it buries every other source (UX-022 only fixed SQL)
status: open
severity: minor
kind: ux
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Find one collection among ~130 (the owner's `portal` database has 130) and then get to the other
sources (Portal's own SQLite, a second Mongo, Postgres...).

## Steps

1. `/database` -> MongoDB source -> click the `portal` database (read-only; nothing is written).
2. Look for a filter box or a way to collapse the source; scroll to the next source.
   `node .claude/qa/scripts/QA-246.mjs` measures it.

## Expected

Same affordances as SQL sources after UX-022: a "Filter N collections..." input when the list is long,
and a chevron that collapses the source (the SQL branch uses `tableList` and an
`aria-expanded` chevron button).

## Actual

The Mongo branch of `SourceNode.svelte` renders every collection with no filter and no collapse control.
With `portal` open the next source ("Portal (this app)") starts **4,103 px** below the top of a sidebar
that is 574 px tall; finding `workouts` means scrolling through 130 rows. The one filter box visible in the sidebar
belongs to the SQLite source and is a different list. With more Mongo sources (each lists its databases at the top level
and cannot be folded away) the sidebar is longer still.

## Evidence

`.claude/qa/shots/QA-246-before-130-collections-bury-other-sources.png`,
`QA-246-before-130-collections-scrolled-to-end.png`, `sweep-database-mongo-portal-130-collections.png`.
UX-022 (verified) covered only the SQL table list.

- Also affects Redis (2026-12-03): every Redis source lists `db0..db15` (16 rows, 14 of them `0` on a default server) with no collapse or filter, so each Redis source adds ~16 rows to the sidebar; with three QA Redis sources plus Mongo/SQLite/Postgres the entries below the first Redis source need several sidebar scrolls. Shot `.claude/qa/shots/sweep-database-redis-sidebar-all-sources.png`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-246.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
