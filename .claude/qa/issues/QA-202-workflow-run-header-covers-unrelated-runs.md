---
id: QA-202
title: The "Workflow run" heading also covers later single runs that were not part of the workflow
status: open
severity: minor
kind: ux
area: action runs list (pipeline-runs, project Actions > History)
mode: tauri
found: 2026-11-30
---

## Use case

See which runs belonged to one workflow run.

## Steps

1. Run a single action (npm run test), then run a workflow.
2. Open Action Runs, or the project's Actions > History.

## Expected

The group visibly ends after the workflow's own steps.

## Actual

The older single run sits directly under the same "Workflow run" heading with no separator. In
History, a failed `npm run lint` looked like part of a CI workflow that had passed.

Cause: `ActionRunList.svelte:148` prints a heading when a group starts and nothing when it ends.

## Evidence

`.claude/qa/shots/QA-202-before-workflow-header-covers-other-runs.png` (the 20:59:22 test run is
not part of the 21:00 workflow), `.claude/qa/shots/sweep-actions-history-grouping.png`

## Repro

Manual — steps above.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
