---
id: QA-373
title: 'History "Rerun" of a pipeline.yml action starts it without the action''s `env` (a run row stores no env)'
status: open
severity: minor
kind: bug
area: projects/actions
mode: backend (found by reading runActions.ts and ActionMeta while fixing QA-327, not run live)
found: 2026-12-09
---

## Use case

Run an action of `.portal/pipeline.yml` that declares `env: { FOO: bar }` from the Actions catalog
(it now gets `FOO`, QA-327), then press Rerun on its History row.

## Steps

1. Project with `.portal/pipeline.yml`: `actions: { where: { run: "node -e \"console.log(process.env.FOO)\"", env: { FOO: bar } } }`.
2. Actions > Catalog > `where` > Run: prints `bar`.
3. History > that run > Rerun.

## Expected

The rerun prints `bar`, as the run it repeats did.

## Actual

Found by code reading, not run live. `rerun()` in `src/lib/domains/actions/runActions.ts` starts the
stored command in the stored folder with `env: { CI: 'true' }` only. The run row keeps no env:
`ActionMeta` (`pipelines/repositories/execution_repository.rs`) has `command`, `working_directory`,
`block_id` and the workflow link, and `variables_json` holds the command's parameters. So the rerun
prints `undefined`. The folder is kept (it is stored), the env is not.

## Evidence

Code only: `runActions.ts` `rerun`, `ExecuteScriptRequest.env` / `ActionMeta`.

## Why it was not fixed with QA-327

Either way is wider than that fix, and the first needs a product call:

- Keep the env with the run row: a new column or JSON field and a migration, and the History UI and
  the MCP `run_status` would then carry env values. A pipeline file's env may hold tokens, so storing
  them in the database history needs an owner's say (store, redact, or store names only).
- Rerun through the catalog action: a plain single-action run has no step id, so the action cannot
  be told from its command text; only workflow steps could be found by `stepId`.

## Repro

manual - steps above (or `scriptExecutionService.executeScript` with an env and then `rerun` of the row).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
