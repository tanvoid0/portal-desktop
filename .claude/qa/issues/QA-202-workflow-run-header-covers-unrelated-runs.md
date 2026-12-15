---
id: QA-202
title: The "Workflow run" heading also covers later single runs that were not part of the workflow
status: verified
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

Root cause: `ActionRunList` printed a "Workflow run" heading where a group started and nothing where it ended, so a later single run sat under it as if part of the workflow.
Fix: rows are now grouped by consecutive `workflowRunId` (`groups`); a workflow group renders as a block (heading plus its rows inside a left rail with indent) and every other row renders flat outside it, so the group visibly ends with its own steps. The list is the same component on Action Runs and the project's Actions > History, so both are covered.
Files: `src/lib/domains/actions/components/ActionRunList.svelte`.
Checks: eslint --max-warnings 0 and prettier --check on the file, `pnpm check` (0 errors, 0 warnings). Not seen in the running app (no dev app was up); the tester should look at it in History.

## Verification

2026-12-15. Mode: browser UI on http://localhost:1420 backed by the real DEV daemon :18421 (`pnpm dev:web`, no window, no CDP). Fixtures: throwaway "QA Verify ..." projects under the session scratchpad, all removed afterwards.

Ran: "QA Hello" (single), the "QA Flow" workflow (2 steps), then "Test" (single) and "QA Second"; then the workflow again. `node .claude/qa/scripts/QA-202-verify.mjs <projectId>`.

Result: fixed. On Action Runs and on the project's Actions > History a workflow run is now a block: "Workflow run" heading, rows inside a left rail with indent, and exactly its own two steps. The single runs above and below it (npm run test, node -e second, hello) render flat outside the block, so the group visibly ends. Two workflow runs in one list give two separate blocks. Dark theme and the 1024x600 window with a run open look right too.

After: `.claude/qa/shots/QA-202-after-workflow-group-ends-action-runs.png`, `QA-202-after-workflow-group-ends-action-runs-3.png`, `QA-202-after-workflow-group-ends-history.png`, `QA-202-after-workflow-group-ends-history-3.png`, `QA-202-after-workflow-group-really-dark.png`. (`QA-202-after-workflow-group-dark.png` is mislabelled: it is the light theme, taken before the theme was switched; keep it, ignore the name.)
