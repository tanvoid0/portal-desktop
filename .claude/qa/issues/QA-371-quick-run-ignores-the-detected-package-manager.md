---
id: QA-371
title: "Quick Run ignores a project's detected package manager: a pnpm project previews and runs npm, or keeps the previous project's choice"
status: verified
severity: major
kind: bug
area: automation/run
mode: tauri
found: 2026-12-07
---

## Use case

Pick a registered project in Quick Run and run "Install" with the project's own package manager.

## Steps

1. Add a project whose folder has `pnpm-lock.yaml` and run "Re-detect stack" (Actions reads
   "Auto (detected: pnpm)" and `pnpm install`). No pin.
2. Automation > Quick Run > "Or pick a registered project" > that project.
3. Queue "Install NPM Dependencies" and press Preview.
4. Pick a project pinned to yarn, then the pnpm project again.

## Expected

"Package manager" reads pnpm and the preview says `pnpm install`.

## Actual

- "Package manager" reads **npm** and the preview says `npm install`.
- After the yarn project, the pnpm project reads **yarn** (the value is only ever written when
  the new project has a pin, so the last pin sticks).

Preview only; I did not press Run. Where (from code): `QuickRunPage.svelte` `handleProjectSelect`
passes `getProjectPackageManager(project)` as the detected manager, which is empty on a normalized
project, and only assigns `packageManager` when the result is non-empty. Actions resolves the
detected name from `package_manager_ids` instead. Noticed by the coder in QA-129 round 3.

## Evidence

`.claude/qa/shots/QA-371-before-quick-run-pnpm-project-says-npm.png`,
`.claude/qa/shots/QA-371-before-quick-run-pnpm-project-keeps-yarn.png`

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-371.mjs` (needs fixtures `QA pnpm` and `QA bare`; use
your instance's CDP port). Prints `REPRODUCED: unpinned pnpm project shows "npm", then "yarn" ...`.

## Fix

2026-12-07.

**Root cause.** As filed: `handleProjectSelect` read the legacy `package_manager` name, which a
normalized project does not have, and assigned only when it got something.

**Change.**

- New `automation/utils/quickRunPackageManager.ts`: waits for `projectIconRegistry.ensureNames`,
  then takes `resolvePackageManagerName` (pin, else detected), the same path Actions uses. It always
  returns one of npm / pnpm / yarn / bun; a cargo or pip project reads npm.
- `QuickRunPage.svelte`: every project pick assigns the result (a later pick or a typed path wins
  over a slow read), and now clears the old preview and run result, as typing a path already did.

**Checks.** `quickRunPackageManager.test.ts` (4 tests) fails 4/4 with the old logic in the helper
and passes with the fix; it covers the helper, not the page's wiring. `pnpm check` and `pnpm lint`
0 errors; automation, actions and projects/utils tests 247 pass.

**Repro.** `CDP_PORT=9222 node .claude/qa/scripts/QA-371.mjs` on dev instance 1 (debug exe built
2026-12-07 17:18, frontend served from this tree): pnpm, `pnpm install`, yarn for the pinned
project, pnpm again, "not reproduced". The two fixture projects were created for the run and
deleted after it. Not driven live: a non-JS project, and a failed registry read.

No MCP impact (frontend only).

## Verification

2026-12-09, mode tauri (dev instance 2, CDP :9223, HEAD f192de15), script `QA-371-live.mjs` + `QA-371-run.mjs`. Fixtures: "QA pnpm" (`package.json` + empty `pnpm-lock.yaml`, no pin; after Re-detect its Actions tab reads "Runs with: Auto (detected: pnpm)"),
"QA bare" (README only, pinned to yarn through `set_project_package_manager_override`), "QA cargo" (`Cargo.toml` only).
Automation > Quick Run > "Or pick a registered project", then queue the Install preset ("Install NPM Dependencies"):
- QA pnpm: "Package manager" = pnpm; Preview: `pnpm install`. Run: "Run completed | 1. Install NPM Dependencies | Success | exit 0 | pnpm install | Already up to date | Done in 71ms using pnpm v12.25.1" (ran pnpm in `D:/build/qa-fixtures/qa371-pnpm`, not npm).
- Then QA bare (pinned yarn): "Package manager" = yarn; the previous project's preview is gone (cleared on pick).
- Then QA pnpm again: "Package manager" = pnpm (no longer keeps yarn).
- QA cargo: "Package manager" = npm (the page default for a non-JS project; no stale value).
Result: holds. Not driven live: a failed registry read.
Seen, not filed: the block is still called "Install NPM Dependencies" in the queue, preview and run result while the command is `pnpm install` (the label is the block's generic name).
Screenshots: `QA-371-after-actions-says-detected-pnpm-2.png`, `QA-371-after-quick-run-pnpm-project-says-pnpm.png` (Preview card `pnpm install`), `QA-371-after-quick-run-yarn-pinned-project.png`,
`QA-371-after-quick-run-pnpm-again-not-yarn.png`, `QA-371-after-quick-run-cargo-project.png`, `QA-371-after-quick-run-ran-pnpm-install-2.png` (Run completed card; the unsuffixed one is above the fold, the result is below it).
Recorded on the board from the qa-tester's report of the same day (QA loop 3); the board could not be written from that session group when the test ran.
