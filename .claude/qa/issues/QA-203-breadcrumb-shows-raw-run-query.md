---
id: QA-203
title: Breadcrumb shows "?run=<uuid>" when a run is open on Action Runs
status: verified
severity: minor
kind: bug
area: pipeline-runs / breadcrumbs
mode: tauri
found: 2026-11-30
---

## Use case

Open a run's details on Action Runs.

## Steps

1. `/pipeline-runs`, click any run.

## Expected

"Home > Action Runs" (the selection is view state, like `task`).

## Actual

"Home > Action Runs > ?run=0b1fa458-4113-44b7-b9bb-cfbd1417cae6". Same class as the earlier
`?task=638` crumb. Reachable since QA-158 made the click navigate with `?run=`.

Cause: `breadcrumbStore.ts:129` ignore list has no `run`.

## Evidence

`.claude/qa/shots/QA-203-before-breadcrumb-raw-run-query.png`

## Repro

`node .claude/qa/scripts/QA-203-204.mjs`

## Fix

Root cause: the generic query-param crumb in `breadcrumbStore.ts` ignores view-state keys (`tab`, `q`, `status`, `task`, ...) but not `run`, the open-run selection on Action Runs.
Fix: added `run` to the ignore list (comment says why). No other page uses `run` as a location.
Files: `src/lib/domains/shared/stores/breadcrumbStore.ts`.
Checks: eslint --max-warnings 0 and prettier --check, `pnpm check` (0 errors, 0 warnings). The repro script could not run here (browser mode shows the waiting screen with no daemon); needs the real app.

## Verification

2026-12-15. Mode: browser UI on http://localhost:1420 backed by the real DEV daemon :18421 (`pnpm dev:web`, no window, no CDP). Fixtures: throwaway "QA Verify ..." projects under the session scratchpad, all removed afterwards.

Ran `node .claude/qa/scripts/QA-203-204.mjs` ("crumb with ?run= present: 0") and `node .claude/qa/scripts/QA-203-204-verify.mjs`, which clicks a real run on Action Runs.

Result: fixed. With the run open the URL is `/pipeline-runs?run=<uuid>` and the breadcrumb reads "Home > Action Runs"; no "?run=" text anywhere on the page, at 1280x800 and 1024x600.

After: `.claude/qa/shots/QA-203-after-breadcrumb-no-run-query.png`
