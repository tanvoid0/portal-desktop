---
id: QA-371
title: "Quick Run ignores a project's detected package manager: a pnpm project previews and runs npm, or keeps the previous project's choice"
status: open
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

<!-- coder -->

## Verification

<!-- qa-tester -->
