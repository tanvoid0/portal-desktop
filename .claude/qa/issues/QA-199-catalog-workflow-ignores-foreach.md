---
id: QA-199
title: A pipeline.yml workflow with foreach, run from the Actions catalog, runs once with no item and reports success
status: open
severity: major
kind: bug
area: projects/actions
mode: tauri
found: 2026-11-30
---

## Use case

Run a workflow from `.portal/pipeline.yml` that fans a step out over a list (`foreach`).

## Steps

1. Project with `.portal/pipeline.yml`: action `qa-fan: { run: node item.js }` (prints
   `process.env.ITEM`) and a workflow step
   `{ action: qa-fan, foreach: { items: [alpha, beta, gamma] } }`.
2. Actions > Catalog > the file workflow > Run.
3. Actions > History.

## Expected

Three runs of `qa-fan`, one per item with `ITEM` set (what the release preview shows for the
same syntax: items_file with 3 lines gave "Ships qa-ship (4 steps)"). Or a clear refusal.

## Actual

One run of `node item.js`, output `qa item=undefined`, all steps "success". Nothing says the
fan-out was skipped. A real `deploy ${ITEM}` step would run once with an empty target.

Likely place (from code): `src/lib/domains/actions/resolver.ts:72` maps workflow steps to
`{ action, needs }` and drops `foreach`; only the Rust release path (`pipeline_file.rs`
`build_steps`) expands it. foreach predates v0.26.1.

## Evidence

`.claude/qa/shots/QA-199-before-foreach-ran-once.png`

## Repro

`node .claude/qa/scripts/QA-199.mjs` (self-contained; prints `item.js runs (expected 3): 1`)

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
