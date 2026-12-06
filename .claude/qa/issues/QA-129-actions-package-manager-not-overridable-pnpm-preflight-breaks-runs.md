---
id: QA-129
title: "Projects > Actions: the package manager is auto-chosen (pnpm) with no per-project override, and every action dies at pnpm's pre-install preflight (lockfile-policy rejection; non-TTY also needs CI=true) before the real command runs"
status: fixed
severity: major
kind: bug
area: projects/actions
mode: tauri
found: 2026-11-11
---

## Use case

A developer runs any Action (Test/Build/Lint) on a project Portal detected as pnpm. They
expect the action's command to run.

## Steps

1. Project "Expo Todo" (id 201), detected PM = pnpm, so all actions are `pnpm …`.
2. Run Test / Build / Lint from Projects > Actions (or the same commands in a non-TTY shell).

## Expected

The action runs, or Portal clearly reports the preflight failure and offers an alternative
(e.g. switch to npm).

## Actual

- pnpm auto-runs a deps-status check (`pnpm install`) before every script. On this machine
  that fails:
  > "The lockfile contains entries that the active policies reject … run `pnpm clean
  > --lockfile` and then `pnpm install`."
  So **Test, Build and Lint all fail at the pnpm gate before the real command runs** (all
  exit 1). In a non-TTY runner pnpm additionally refuses without `CI=true` ("set the CI
  environment variable to true, or confirmModulesPurge to false").
- There is **no UI to pick/override the package manager per project**; detection's choice is
  final, so the whole Actions surface is dead-on-arrival here.
- The coder only succeeded earlier because it used `npm test` / `npx tsc`, bypassing pnpm.

## Why it matters

A single machine-level PM policy makes Portal's entire CI/CD surface unusable for a project,
with no in-app escape hatch. The failure is also opaque (see QA-130 — no run output).

## Suggested fix

- Let the user override the package manager per project (and persist it).
- Run non-interactive actions with `CI=true` (or `--frozen-lockfile=false` / the pnpm
  equivalent) so the runner doesn't deadlock on prompts.
- When the detected PM's preflight fails, surface the error and offer to fall back to npm.

## Evidence

- Ground-truth runs in `D:\projects\trials\expo-todo`: `pnpm run test|build|lint` → lockfile
  policy rejection (exit 1); `CI=true` did not help (policy, not just the TTY prompt).

## Fix

Two rounds. Round 1 removed the hang (non-interactive runs + failure classification); round 2
(below) adds the per-project override and the in-app escape hatch the issue asked for.

Root cause of what remained: the package manager was only ever *detected* (`package_manager_ids`
from lockfiles, first id wins) and the only way to change it, the tech-stack picker on the edit
page, is overwritten by Re-detect and the GitHub-link refresh (`store_stack(.., overwrite=true)`
has no "user chose this" guard). So Actions had no override that stuck, and the failure card
showed a hint but not the preflight text or any way to act on it.

Round 1 (earlier): action runs pass `CI=true` and the Rust runner uses `stdin(Stdio::null())`
(no prompt deadlock); `failure.ts` classifies the pnpm lockfile-policy rejection as
`environment`. `CI=true` does not clear that policy, the real escape is switching the manager.

Round 2:

- **Persisted override that detection never touches.** New nullable column
  `projects.package_manager_override` (migration `m20261206_000058`, `has_column`-guarded), written
  only by the new RPC `set_project_package_manager_override` (`npm|pnpm|yarn|bun`, blank clears;
  capability `terminal.exec` because it decides which binary a project's scripts run under).
  `store_stack`, `refresh_project_metadata`, the GitHub refresh and `update_project` do not write it
  (a Rust test pins a manager, runs `store_stack(.., true)` and `update_project`, and checks the
  pin survives while the detected ids change). The detected manager still shows as the tech stack.
- **Detection respects it.** `effectivePackageManager` (`projects/utils/packageManager.ts`) is used by
  `resolvePackageManagerName` (so `profileFromProject`, the catalog, doctor, n8n adapter get npm
  commands), `frameworkStarterService` and `QuickRunPage`. Rust `resolve_package_manager` also
  honors the pin (project pipeline runs and retry used to rewrite `npm ...` back to the lockfile
  manager); catalog action runs are not rewritten by the Rust runner.
- **In-app escape hatch.** "Runs with" select in the Actions panel header (Auto (detected: pnpm) /
  npm / pnpm / yarn / bun; wraps on narrow windows, labelled, disabled while a run, diagnose or a
  save is in flight) and a one-click **Switch to npm** on the failure card, both through
  `projectActions.setPackageManager` (saves, invalidates the project queries, reloads the catalog,
  clears the stale failure, toasts, and on error logs + toasts and resets the select).
- **Failure shown with its text.** The failure card keeps the hint (now says it is a
  package-manager preflight failure and where to switch) and adds a collapsed "Show output" with
  `preflightExcerpt` (the `ERR_PNPM_`/lockfile/policy lines, else the last lines). Classification
  tolerates pnpm wrapping the message across lines.

Files: `src-tauri/portal-core/src/{migrations/m20261206_000058_*.rs,migrations/mod.rs,entities/project.rs}`,
`src-tauri/portal-core/src/domains/projects/{entities/project.rs,repositories/project_repository.rs,services/project_service.rs,pipelines/services/execution_service.rs}`,
`src-tauri/src/{domains/projects/commands.rs,lib.rs}`,
`src/lib/domains/projects/{types/index.ts,utils/normalizeProject.ts,utils/packageManager.ts,api/projectApi.ts,generated/ProjectResponse.ts,pipelines/services/frameworkStarterService.ts}`,
`src/lib/domains/actions/{profile.ts,failure.ts,state/projectActions.svelte.ts,components/{DoctorFailureCard,ProjectActionsPanel,PackageManagerPicker}.svelte}`,
`src/lib/domains/automation/components/QuickRunPage.svelte`.

Checks: `pnpm check` 0 errors; `pnpm lint` exit 0 (0 errors); vitest
`src/lib/domains/{actions,projects,automation}` 26 files / 183 tests pass (new:
`packageManager.test.ts`, `normalizeProject.test.ts`, `profile.test.ts`, extended
`failure.test.ts`); `cargo check --manifest-path src-tauri/Cargo.toml` clean; portal-core
`cargo test --lib -- override pinned_package_manager` pass (validation, clear, rejection,
survives re-detect and update, pin beats lockfile in the runner).

Review follow-up (independent review of c63046c8):

- **Switch to npm only when it can help:** offered for a default action only when building that
  same action with npm gives a different command (`npmDefaultCommand`), and for commands that read
  `${PACKAGE_MANAGER}`. For a hard-coded command (`.portal/pipeline.yml`, a custom action, or a
  literal project command such as `pnpm --filter web build`, or a start command of
  `pnpm run storybook`) the card says to edit it there.
- **Pin applies to JS projects only:** the "Runs with" select shows only when the detected manager is
  npm, pnpm, yarn or bun (or a pin exists, so it can be cleared), and a pin no longer replaces a
  cargo project's default actions. An undetected manager still takes the pin. Known limits: a
  project whose first detected manager is cargo (possible for Tauri) cannot be pinned, and the Rust
  pipeline runner still applies a stored pin whatever the ecosystem.
- `pnpm gen:types` run once: no-op, the hand-edited `ProjectResponse.ts` matches the generator.

Follow-up gates: `pnpm check` 0 errors; vitest `src/lib/domains/{actions,projects}` 24 files / 206
tests pass; portal-core `cargo test` (31 tests) and `cargo check` clean; prettier and eslint on the
touched files with 0 errors (full `pnpm lint` not rerun).

Last review round (re-review of c88fadb3): the switch was still offered for commands the pin does
not change, because a regex guessed from the command's shape. The regex is gone (see above); a
default that can no longer be rebuilt gets neither the button nor the hard-coded hint. Files:
`actions/{defaults.ts,failure.ts,state/projectActions.svelte.ts,components/{DoctorFailureCard,ProjectActionsPanel}.svelte}`.

Last-round gates: `pnpm check` 0 errors; vitest `src/lib/domains/{actions,projects}` 25 files / 220
tests pass; portal-core `cargo test --lib -- pipeline_file foreach_tests override
pinned_package_manager release_setup` 38 passed; `cargo check` clean; prettier and eslint on the
touched files with 0 errors (full `pnpm lint` not run).

Needs a live run (tester): on a pnpm project that hits the lockfile policy (Expo Todo), run Test:
expect a fast failure card with the hint, "Show output" with the ERR_PNPM lines and a "Switch to
npm" button; click it, rerun and see `npm run test`. Pick Auto to clear. Click Re-detect on the
project page and confirm the "Runs with" choice is still npm. Check the select on a narrow window.

Other: the plain-action `cwd`/`env` gap found on the way is QA-327. MCP: no existing RPC changed;
`set_project_package_manager_override` is new and `ProjectResponse` gained
`package_manager_override`, neither is in the Portal MCP yet (`portal.js` not edited).

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
Code + gates green (`pnpm check`/`pnpm lint`/`cargo check`). Live verify pending: run an
Action on a pnpm project detected to hit the lockfile policy → expect a fast `environment`
failure with the switch-PM hint, not a hang.
