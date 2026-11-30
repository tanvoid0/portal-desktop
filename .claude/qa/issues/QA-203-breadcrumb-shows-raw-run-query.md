---
id: QA-203
title: Breadcrumb shows "?run=<uuid>" when a run is open on Action Runs
status: open
severity: minor
kind: bug
area: pipeline-runs / breadcrumbs
mode: tauri
found: 2026-11-30
---

## Use case

Open a run's details on Action Runs.

## Steps

1. `/pipeline-runs`, click any run.

## Expected

"Home > Action Runs" (the selection is view state, like `task`).

## Actual

"Home > Action Runs > ?run=0b1fa458-4113-44b7-b9bb-cfbd1417cae6". Same class as the earlier
`?task=638` crumb. Reachable since QA-158 made the click navigate with `?run=`.

Cause: `breadcrumbStore.ts:129` ignore list has no `run`.

## Evidence

`.claude/qa/shots/QA-203-before-breadcrumb-raw-run-query.png`

## Repro

`node .claude/qa/scripts/QA-203-204.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
