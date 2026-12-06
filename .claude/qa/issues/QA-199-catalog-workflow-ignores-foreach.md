---
id: QA-199
title: A pipeline.yml workflow with foreach, run from the Actions catalog, runs once with no item and reports success
status: fixed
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

Root cause: `fileWorkflowsToUnified` (`src/lib/domains/actions/resolver.ts`) mapped each workflow
step to `{ action, needs }` and dropped `foreach`, so the catalog ran the action once with no
item and reported success. Only the Rust release path (`pipeline_file.rs` `build_steps`) expanded
it.

One source of truth: the Rust expansion is reused, not copied into TypeScript.

- `build_steps` is now a thin mapper over a new `build_nodes` (`pipeline_file.rs`): the
  persisted runner rows are byte-identical, so the release preview, `release_validate` and
  release runs are unchanged, except that a workflow with a reserved or invalid `as` is now
  refused (a test pins that `build_nodes` and `build_steps` always agree on count, ids,
  `dependsOn` and env).
- New read-only RPC `workflow_plan(project_id, workflow_id)` (`ExecutionService::plan_file_workflow`,
  `pipelines/commands.rs`, registered in `lib.rs`): strict `items_file` resolution (a missing,
  empty or duplicated list is an error, same as a real run), absolute `cwd`, per-node `env`
  and `item`. It writes nothing. Steps that use a built-in or custom action (not defined in the
  file) pass through as `external` nodes, so a workflow mixing `install` with a `foreach` step
  still works; a `foreach` on an undefined action is refused with a clear message. The
  `release:` block's env is not applied to catalog runs.
- `actionsService.ts` `expandFanOut`: for a local workflow with a `foreach` step, preview and
  run use the plan's nodes (`ids` like `qa-fan:alpha`) instead of the declared steps; each node runs
  with the item in both `env` and `${VAR}` parameters; `only` selects every node of the named
  actions; `stopOnError` behaves as before. A `foreach` workflow with no registered project
  (directory run) or an RPC error (e.g. a bad `items_file`, or `as: PROJECT_PATH`) is refused with
  a failed result and zero processes started; the failed step's error is toasted by the panel like
  the circular-dependency error.
- `pipelineFile.ts`: `foreach` is kept and structurally validated (an object; `items` a list of
  scalars; `items_file`/`as` scalars, which Rust reads as text); emptiness and duplicates are
  checked only in strict (doctor verify) mode so a bad list never hides the whole file, it is
  refused at run time with the Rust message.
  `types.ts`, `resolver.ts`, `workflowPlan.ts` (new RPC wrapper) carry the types.

Files: `src-tauri/portal-core/src/domains/projects/pipelines/services/{pipeline_file,execution_service}.rs`,
`src-tauri/src/domains/projects/pipelines/commands.rs`, `src-tauri/src/lib.rs`,
`src/lib/domains/actions/{actionsService,pipelineFile,resolver,types,workflowPlan}.ts`.

Checks: `pnpm check` 0 errors; `pnpm lint` exit 0 (0 errors, prettier + shadcn check pass);
`vitest run --project server src/lib/domains/{actions,projects,automation}` 26 files / 183 tests
pass (new: `actionsService.foreach.test.ts`, `workflowPlan.test.ts`, foreach block in
`resolver.test.ts`); `cargo check --manifest-path src-tauri/Cargo.toml` clean; portal-core
`cargo test --lib -- pipeline_file foreach_tests` pass (inline and `items_file` fan-out, external
passthrough, foreach on undefined action, release env gating, strict `items_file` errors,
no DB rows written by the plan).

Review follow-up (independent review of c63046c8):

- Fan-out runs with a `cwd` now show in the project's Actions > History: a run is listed when its
  working directory is the project folder or inside it (`projectScope.ts`; a sibling like
  `D:/project2` does not match `D:/proj`). A run inside another registered project nested in that
  folder is listed under the innermost one only.
- `foreach.as` is validated once, in Rust `pipeline_file::build_nodes`, for the workflow being
  built only: a valid env var name; Portal's placeholders, `HOME`,
  `SHELL` and `NODE_OPTIONS` are reserved as spelled; `CI`, `RELEASE_DRY_RUN`, `BUMP`, `PATH` and
  the other Windows names in any
  case. The TS copy is gone. The read-only RPC `pipeline_check` reports it per workflow, so the
  catalog leaves that workflow out with a warning and strict doctor verify throws.
- A fan-out step is capped at 100 items on catalog runs only (`MAX_FANOUT_ITEMS`, documented in
  `ACTIONS.md`), with an error naming the step and the limit; releases and their preview are not
  capped. `pipeline_check` reports an inline list over the limit.
- A `foreach` of a shape Rust cannot read (for example `items: "a,b"`) drops only that workflow
  from the catalog and adds a visible warning instead of hiding the whole `pipeline.yml` (strict
  doctor verify still throws). Rust `parse` still rejects the whole file for such a shape, for no
  items or a duplicate item, so releases and the other `foreach` workflows in that file refuse with
  its message until fixed; the shape warning says so. No items and duplicates get no catalog
  warning, only the message when something runs.

Follow-up gates: `pnpm check` 0 errors; vitest `src/lib/domains/{actions,projects}` 24 files / 206
tests pass; portal-core `cargo test` (31 tests) and `cargo check` clean; prettier and eslint on the
touched files with 0 errors (full `pnpm lint` not rerun).

Last review round (re-review of c88fadb3), folded into the points above: the `as` check moved out
of `parse` and the cap off the release path (both had refused releases that `main` ran), the
innermost-project rule, and the warning text. Further files:
`actions/{projectScope.ts,state/projectActions.svelte.ts}`.

Last-round gates: `pnpm check` 0 errors; vitest `src/lib/domains/{actions,projects}` 25 files / 220
tests pass; portal-core `cargo test --lib -- pipeline_file foreach_tests override
pinned_package_manager release_setup` 38 passed; `cargo check` clean; prettier and eslint on the
touched files with 0 errors (full `pnpm lint` not run).

Not covered here (needs the live app): run `node .claude/qa/scripts/QA-199.mjs` against a dev
build; expect `item.js runs (expected 3): 3`, each with `ITEM` set, and the preview listing 3
steps. Also try an `items_file` that is missing/empty (expect a refusal toast, nothing started)
and the release page preview for the same file (expect the same count as before). Add a second
workflow with `as: PATH`: expect it gone from the catalog with a warning, the release unaffected.

Other: file actions' `cwd`/`env` on plain (non-foreach) catalog runs are still ignored, filed as
QA-327. No MCP impact on existing tools; `workflow_plan` and `pipeline_check` are new read-only
RPCs the Portal MCP does not expose yet.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
