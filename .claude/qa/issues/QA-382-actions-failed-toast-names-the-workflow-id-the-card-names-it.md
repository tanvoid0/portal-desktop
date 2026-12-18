---
id: QA-382
title: "Actions: the failure toast says \"qa-ci failed\" (the id) while the failure card says \"QA CI failed at ...\" (the name)"
status: fixed
severity: polish
kind: copy
area: projects/[id] (Actions)
mode: tauri
found: 2026-12-10
---

## Use case

Run a workflow from the Actions catalog and read what the toast and the card say about it.

## Steps

1. A project with `.portal/pipeline.yml` workflow `qa-ci` named "QA CI" (fixture "QA run details"). Actions > Catalog > QA CI > Run, let it fail.

## Expected

Toast and card use the same name for the run: "QA CI failed" (the card already resolves the catalog name, QA-215). The same for the success toast "Ran qa-ci".

## Actual

Toast (top right): "qa-ci failed / Exit code 1 · FAIL mix.js finished with errors". Card below the header: "QA CI failed at QA Mix Fail (exit 1)". For an action run alone the toast says e.g. "qa-env failed" next to "QA Env Fail failed (exit 1)". Ids with colons or dashes read as internals.

Cause in code (read, not guessed): `ProjectActionsState.runTarget` in `src/lib/domains/actions/state/projectActions.svelte.ts` (~line 401) builds the toast title from `target` (the id) while `summarizeFailure` is given the catalog.

## Evidence

`.claude/qa/shots/QA-382-before-toast-names-id-card-names-workflow.png` (toast "qa-ci failed" above the card "QA CI failed at QA Mix Fail (exit 1)").

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-215-332-333-run.mjs "QA run details" "QA CI" QA-382-recheck 1280x800`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
