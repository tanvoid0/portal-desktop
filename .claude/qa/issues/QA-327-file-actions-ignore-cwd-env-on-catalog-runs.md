---
id: QA-327
title: "Projects > Actions: a pipeline.yml action's `cwd` and `env` are ignored when it runs from the Actions catalog (plain actions and non-foreach workflows)"
status: open
severity: major
kind: bug
area: projects/actions
mode: tauri
found: 2026-12-06
---

## Use case

Run an action from `.portal/pipeline.yml` that declares `cwd: server` and/or `env: { FOO: bar }`
(documented in `docs/development/ACTIONS.md`) from the Actions catalog.

## Steps

1. Project with `.portal/pipeline.yml`: `actions: { where: { run: "node -e \"console.log(process.cwd(), process.env.FOO)\"", cwd: server, env: { FOO: bar } } }`.
2. Actions > Catalog > `where` > Run. Read the output in History.
3. Add `workflows: { w: { steps: [ { action: where, foreach: { items: [a] } } ] } }` and run `w`: compare.

## Expected

The action runs in `<project>/server` with `FOO=bar`, however it is started (the release runner
does exactly that).

## Actual

Found by code reading while fixing QA-199, not live-run. `fileActionsToUnified`
(`src/lib/domains/actions/resolver.ts`) maps only `run`/`name`/`description`/`category`/`longRunning`:
`cwd` and `env` are dropped, so a plain catalog run executes in the project root with no `FOO`.
Since QA-199 a `foreach` workflow takes its steps from the Rust plan (`workflow_plan`), which does
carry `cwd` and `env`, so the same action now behaves differently depending on which workflow
runs it.

Related gaps on the catalog path: `${VAR}` placeholders inside `env` values are expanded by the
release runner but not by `script_execution_service`; and the `release:` block's `env` is
deliberately not applied to catalog runs (a catalog run is not a release).

## Evidence

Code only: `resolver.ts` `fileActionsToUnified`, `docs/development/ACTIONS.md` (cwd/env section),
`actionsService.ts` `runActionList` (passes only `CI=true`, and `options.cwd`, for non-expanded actions).

## Repro

manual: steps above.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
