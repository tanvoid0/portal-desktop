---
id: QA-327
title: "Projects > Actions: a pipeline.yml action's `cwd` and `env` are ignored when it runs from the Actions catalog (plain actions and non-foreach workflows)"
status: fixed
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

Cause: `fileActionsToUnified` (`resolver.ts`) copied only `run`/`name`/`description`/`category`/`longRunning`
off a file action, so the catalog's action had no `cwd`/`env` for `runActionList` (which already
honours `action.cwd` / `action.env`). Separately, `execute_script` passed `env` to the process
without expanding `${NAME}` placeholders, which the release runner does.

Change: `fileActionsToUnified` now sets `cwd` (made absolute under the project, an absolute one kept, as
Rust's `Path::join` does) and `env` (scalars as text; a list/map value is left out with a catalog warning).
`script_execution_service::expand_env` fills `${NAME}` in env values from the run's parameters (raw, as
the release runner does), so plain actions, non-foreach workflows and foreach nodes all read alike.
The `release:` env stays out of catalog runs, as intended.

Files: `src/lib/domains/actions/resolver.ts`, `types.ts` (comments); `src-tauri/portal-core/src/domains/scripts/services/script_execution_service.rs`.
Tests: `resolver.test.ts` "cwd and env of a file action" (5, failed before), `actionsService.foreach.test.ts`
(plain run and plain workflow start in the action's cwd with its env), Rust
`script_facade_runs_in_its_folder_with_env_filled_from_parameters` (ran a real process in a temp dir; failed
before with `x-${NAME}`) and `expand_env_fills_values_and_leaves_unknown_names`.
Gates: `pnpm check`, `pnpm lint` clean; clippy `-D warnings` clean in both crates.
Review follow-up: `cwd` is now resolved (`resolvePath` in `projectScope.ts`, both separators, drive letters,
UNC; `..` stops at the root), and `isInsideProject`/`isProjectRun` resolve `.`/`..` too, so a run filed
under `<project>/../other` is no longer claimed by the project. A cwd that leaves the project still runs
(as in the release runner) but adds a catalog warning (shown by the Actions panel) and an app-log warning.
A cwd inside a nested registered project (`apps/web`) is filed under that project, the same rule QA-199's
fanned-out nodes already follow; unchanged. Tests: `projectScope.test.ts` (dot segments), `resolver.test.ts`
(resolved cwd, warning).
Not covered: History "Rerun" (`runActions.ts` `rerun`) re-sends the stored command and folder with only
`CI=true`, so a rerun of such an action loses its env (a run row stores no env). Filed as QA-373: storing
env needs a migration and a call on keeping possible tokens in history. Not driven live; re-check
steps 2 and 3 of the issue. No MCP impact (`portal.js` `run` sends only `CI`).

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
