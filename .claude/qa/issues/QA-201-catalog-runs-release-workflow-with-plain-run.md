---
id: QA-201
title: The Actions catalog lists the release ship workflow with a plain Run button, outside the Ship dialog
status: fixed
severity: major
kind: ux
area: projects/actions
mode: tauri
found: 2026-11-30
---

## Use case

A project declares `release: { ship: qa-ship, rehearse: qa-ship-dry }` in
`.portal/pipeline.yml`. Shipping should go through Rehearse / Ship.

## Steps

1. Open the project > Actions > Catalog.

## Expected

The release workflows are not runnable as ordinary workflows, or are marked as release and ask
before running.

## Actual

`qa-ship` and `qa-ship-dry` appear as ordinary "file" workflows with a Run button next to CI.
Not pressed (no release pipelines in this sweep). From code, `runTarget`
(`state/projectActions.svelte.ts:237`) has no release check and no confirmation, so Run would
execute the ship commands locally, without the release env, and without foreach (QA-199).

Why needs-decision: 7e884f6 says release rows run only through the release runner. Whether the
catalog may still run the same workflow from the file is the owner's call.

## Evidence

`.claude/qa/shots/QA-201-before-release-workflow-plain-run.png`

## Repro

Manual, view only.

## Fix

2026-11-30. Stopgap chosen by the owner's "fix both": ask before running, do not hide.
Whether the catalog should offer release workflows at all is still the owner's call.

- `releaseGuard.ts` (new, with tests): asks for the ship and rehearse workflows (including
  server-only), and for a ship step that nothing else needs or whose id, name or command says
  publish/release/deploy/push/tag/ship/upload. `state/projectActions.svelte.ts` shows the confirm.
- Known limits: a publishing step in the middle of a ship workflow with a neutral id, name and command is
  not caught; on this repo `preflight` also asks, because its command names the release script;
  remote GitHub / n8n workflows run without asking; Diagnose & fix can re-run a failed publish
  step to verify its fix; without a `release:` block nothing asks.
- QA-199 is not fixed. Restoring `cwd`/`env` there makes this repo's own ship runnable from the
  catalog, so keep this guard in front of it.
- Checks: actions unit tests pass; `QA-201.mjs` passes 7 of 7 in the dev app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
