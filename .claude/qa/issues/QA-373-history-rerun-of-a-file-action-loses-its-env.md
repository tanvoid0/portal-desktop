---
id: QA-373
title: 'History "Rerun" of a pipeline.yml action starts it without the action''s `env` (a run row stores no env)'
status: verified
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

Decided 2026-12-19: store env NAMES only. Migration `m20261219_000061_add_run_env_names` adds `pipeline_executions.env_names_json`; `ActionMeta.env_names` is saved with the run (sorted, `CI` left out) and returned as `envNames`; `execute_script` fills it. `rerun` in `runActions.ts` finds `.portal/pipeline.yml` upward from the run folder, finds the action by its `run:` text and takes the values for the stored names from it; a missing file, action or name shows a toast, logs an error and starts no run. Checks: `run_keeps_env_names_only_and_touches_its_project` passes (value never reaches the row), clippy -D warnings, `pnpm check`, eslint and prettier clean. No MCP impact (`portal.js` reads `command` and `workingDirectory` only).

Residuals: a `${param}` in an env value stays unexpanded on rerun (parameters are not passed); two actions with the same command text can swap values (action id is not recorded); runs from before this change and workflow runs store no names, so their rerun still loses the env. Not seen live.

## Verification

2026-12-19, browser mode (Playwright, Edge) on the dev daemon 18421, fixture `D:\build\qa-fixtures\b11-env` (pipeline.yml needs `version: 1`). Catalog > where > Run printed `bar`; History > Re-run printed `bar` again. Both run rows carry `envNames: ["FOO"]`; `bar` appears only in the run output, not in the parameters (read from the rpc result, not the SQLite row). After removing FOO from the file, Re-run showed the toast `Could not start run: Action "where" in .portal/pipeline.yml no longer sets FOO`, started no run and logged an error. Not covered: a pre-change run that had an env (none in dev data; old runs have empty `envNames`). Notes: `qa-batch-11-notes\B.md`.
