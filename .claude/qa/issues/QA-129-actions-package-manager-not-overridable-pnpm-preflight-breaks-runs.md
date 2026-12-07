---
id: QA-129
title: "Projects > Actions: the package manager is auto-chosen (pnpm) with no per-project override, and every action dies at pnpm's pre-install preflight (lockfile-policy rejection; non-TTY also needs CI=true) before the real command runs"
status: verified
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

Round 3 (2026-12-07 reopen: "Runs with" reads the wrong detected manager after a direct load).

Root cause (tester's suspicion confirmed): `projectIconRegistry` kept plain `Map`s, so a `$derived`
that resolved before the load never re-ran, and `resolveDetectedPackageManagerName` turned "cannot
name it yet" and "nothing detected" both into `npm`.

- The registry tables are `SvelteMap`s, so every `$derived` over the registry follows the load.
- Detected is now a name, `null` (nothing detected) or `undefined` (ids the registry cannot name:
  not loaded, or its read failed). Unknown shows no select unless a pin exists to clear; nothing
  detected reads "Auto (default: npm)" and still takes a pin. Commands still fall back to npm.
- Other callers: `ProjectCard`, `ProjectRow`, `ProjectTechStack` and the projects page already wait
  for the registry; catalog, run, doctor and n8n paths run after the awaited load in `resolver.ts`.
- Noticed, not changed: `QuickRunPage` never reads the detected manager (it uses
  `getProjectPackageManager`, empty on a normalized project), so an unpinned pnpm project stays on
  npm there; and a failed registry read is still marked loaded, with no retry.

Files: `src/lib/domains/projects/utils/{iconRegistry,packageManager,packageManager.test}.ts`,
`src/lib/domains/actions/{profile.ts,profileReactivity.test.ts,components/PackageManagerPicker.svelte}`.

Checks: `pnpm check` 0 errors; vitest `src/lib/domains/{actions,projects,automation}` 32 files / 247
tests pass; prettier clean and eslint 0 errors on the touched files. The new reactivity test fails on
the old code (all three projects read `npm`) and with plain `Map`s restored. Not run in the live app.
MCP: no impact.

Round 3 review follow-up (replaces the "Unknown shows no select" rule, the "no retry" note and the
test file above). Round 3 had a regression: a manager the registry could not name (failed read, or a
row added after the load) stayed unknown for good, so an unpinned pnpm project lost "Runs with" and
ran npm without saying so.

- Unknown now lasts only while the registry is reading. After that an unnamed manager reads
  "Auto (default: npm)" and the select stays.
- A failed read shows one error toast (which also logs it), is not marked loaded, and is retried by
  the next load. The catalog re-reads when the project has a manager added since (`ensureNames`).
- `profileReactivity.test.ts` is replaced by `profileRegistryLoad.test.ts`, with no `node_modules`
  paths or `ts-expect-error`. Its three tests fail on the old code. It checks only that the tables
  are `SvelteMap`s; real reactivity (good and failed read) was checked once with the old test.

Files also touched: `actions/resolver.ts`. Checks: `pnpm check` 0 errors; vitest
`src/lib/domains/{actions,projects,automation}` 32 files / 249 tests pass; prettier clean, eslint 0
errors. Not run in the live app, so the failure toast has not been seen on screen.

Second review follow-up: `ensureNames` now re-reads at most once per unknown id (an id missing from
the table reloaded all six tables on every catalog resolve and remounted "Runs with"); a failed read
is still retried. Test added in `profileRegistryLoad.test.ts`. `pnpm check` 0 errors, `pnpm lint`
exit 0 (warnings only), vitest actions/projects/automation 250 pass.

## Verification

Code + gates green (`pnpm check`/`pnpm lint`/`cargo check`). Live verify pending: run an
Action on a pnpm project detected to hit the lockfile policy → expect a fast `environment`
failure with the switch-PM hint, not a hang.

2026-12-07, mode tauri, instance 2 (CDP 9223), main b3a83b21 (code de8eb46b + other sessions'
uncommitted transcripts.rs/lib.rs edits). **Result: reopened.** The pin and the escape hatch work; the
"Runs with" control reads the wrong detected manager after a direct load of the project page.

Still wrong:
- After the top bar's "Refresh page" (or any direct load of `/projects/<id>?tab=actions`) the select can
  stick on "Auto (detected: npm)". On a Rust project the select then appears, which it must not: 6 of 16
  "Refresh page" clicks on `QA cargo`. Its menu offers npm/pnpm/yarn/bun; picking npm toasts "Actions
  now run with npm" and saves `package_manager_override = npm` on the Rust project (commands stay
  `cargo ...`, label then "npm (not used)"; Auto cleared it).
- On the pnpm project the label read "detected: npm" while the catalog showed `pnpm run test` (roughly 1
  load in 4, stayed 20 s). Running Test corrected the label and "Switch to npm" was still offered (2 of
  2 immediate runs).
- Normal click path (Projects list > project > Actions) was right 6 of 6.
- Likely place (from code): `ProjectActionsPanel.svelte` `detectedPm`/`currentPm` are `$derived` from
  `projectIconRegistry`, a plain non-reactive object, and nothing there awaits `ensureLoaded()`; if the
  project arrives before the registry, `resolveDetectedPackageManagerName` falls back to 'npm' and is
  not recomputed. The catalog path does await it (`resolver.ts`), so the commands are right.
- Related, every load: a folder with no manifest at all shows "Auto (detected: npm)" although nothing
  was detected (same fallback; taking a pin there is per the Fix, the word "detected" is not true).
- Repro: add a Rust folder as a project, open its Actions tab, click "Refresh page" a few times.
- Shots: `.claude/qa/shots/QA-129-after-rust-project-shows-runs-with.png`, `.claude/qa/shots/QA-129-after-rust-project-pinned-npm.png`,
  `.claude/qa/shots/QA-129-after-stale-detected-npm.png`.

Passed:
- Setup: throwaway `QA pnpm gate` (`packageManager: pnpm@11.17.0`, already in the corepack cache;
  project-local `minimumReleaseAge` in `pnpm-workspace.yaml`; no global config changed; no git repo).
  `D:\projects\trials\expo-todo` no longer exists, so nothing was copied from it. Under pnpm 12.25.1
  (corepack's default here) the same policy only warns and the script still runs.
- Test: failed in 2 s, "Environment" card, preflight hint, "Switch to npm"; "Show output" had
  `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` and "lockfile contains entries that the active policies
  reject" (`.claude/qa/shots/QA-129-after-test-failure-card.png`, `.claude/qa/shots/QA-129-after-test-failure-card-show-output.png`).
- Switch to npm: toast, card cleared, select "npm", catalog `npm install / npm run build / npm run test /
  npm run lint`; rerun ran `npm run test`, exit 0, "qa test ran" (`.claude/qa/shots/QA-129-after-switched-to-npm.png`,
  `.claude/qa/shots/QA-129-after-rerun-npm-run-test.png`).
- Pin survived: editing the description and test command, a full page reload, "Re-detect stack" in the
  header menu and "Re-detect" on Overview (`.claude/qa/shots/QA-129-after-edit-and-reload-pin-kept.png`,
  `.claude/qa/shots/QA-129-after-redetect-pin-kept.png`).
- Auto: override back to null, commands back to pnpm.
- Hard-coded `.portal/pipeline.yml` command `pnpm run test`: no Switch button under Auto or an npm pin,
  hint names the file (`.claude/qa/shots/QA-129-after-hardcoded-card-in-view.png`). The project's own literal
  `pnpm exec node -e ...` test command: no button, hint names the project's command. A
  `${PACKAGE_MANAGER} run test` file action offered the switch and then ran `npm run test`.
- Narrow: 1024x600 (window minimum), 768 and 480 px emulated: no horizontal overflow of the header,
  label and select wrap, menu opens from the keyboard (`.claude/qa/shots/QA-129-after-runs-with-1024px.png`,
  `.claude/qa/shots/QA-129-after-runs-with-480px-menu-open.png`).
- Select disabled while a run was in flight. Dark theme (class toggled for the shot) readable
  (`.claude/qa/shots/QA-129-after-failure-card-dark.png`).
- Migration `m20261206_000058` is in `seaql_migrations`; `projects.package_manager_override` (varchar,
  nullable) exists in instance 2's database.

Not tested: upgrading a database that already has projects (instance 2 started empty; I did not restart
a process I had not started); the failed-save path of the select; yarn/bun pins; the pin in project
pipeline runs and retry; "Diagnose & fix" (starts an agent).

2026-12-07 (round 3), mode tauri, throwaway instance 2 (CDP 9223), main 33d91858 + the uncommitted
fixes, database started empty. **Result: verified.**

- `QA-129-reloads.mjs 18` on `QA cargo`, `QA pnpm`, `QA bare` (no manifest): 18 full reloads plus 18
  "Refresh page" clicks each, 108 loads, 0 wrong. Cargo never showed the select; pnpm always
  "Auto (detected: pnpm)" with `pnpm install / run build / run test / lint`; bare always
  "Auto (default: npm)". A DOM observer saw no other value flash while loading.
- `QA-129-registry-fail.mjs` (package-manager reads forced to fail): one "Could not read the tech
  stack lists" toast ("Actions may fall back to npm ..."), select kept as "Auto (default: npm)",
  commands npm; the next client-side load read "Auto (detected: pnpm)" and pnpm commands.
  `.claude/qa/shots/QA-129-after-registry-read-failed.png`.
- Neighbourhood: picking yarn saved the pin and changed the commands, survived a reload, Auto
  cleared it.
- Shots: `.claude/qa/shots/QA-129-after-round3-pnpm-actions-tab.png`,
  `.claude/qa/shots/QA-129-after-round3-{cargo,pnpm,bare}-after-reloads-3.png`.
- Quick Run still ignores the detected manager: filed as QA-371.

Not retested this round: the failure card / "Switch to npm" flow (passed earlier today).
