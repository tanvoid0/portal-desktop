---
id: QA-204
title: Page title is cut to "A..." while its description keeps the width (Action Runs)
status: verified
severity: minor
kind: ux
area: pipeline-runs / components/shell/page-header.svelte
mode: tauri
found: 2026-11-30
---

## Use case

Know which page you are on in a narrow window.

## Steps

1. Window 1024x600, `/pipeline-runs`.
2. Click a run.

## Expected

The title stays whole; the description truncates or wraps first.

## Actual

Without a run open: "Action R...". With the detail pane: "A..." (33px of 114px), while the
description still shows "Every action run across y...". At 1280 with a run open: "Actio...".

Cause: `page-header.svelte` gives h1 and description the same `min-w-0 truncate`, so the long
description squeezes the title. Any PageHeader with a long description can do this.

## Evidence

`.claude/qa/shots/QA-204-before-title-truncated.png`,
`.claude/qa/shots/sweep-header-title-cut-pipeline-runs-1024.png`

## Repro

`node .claude/qa/scripts/QA-203-204.mjs`

## Fix

Root cause: in `page-header.svelte` the h1 and the description were both `min-w-0 truncate` flex items with flex-basis auto, so when the row was too narrow they shrank in proportion to their content width and the long description squeezed the title too.
Fix: the description is now `flex-1` (basis 0), so it only gets what the title and badge leave over and truncates first; the title shrinks only when it cannot fit alone. A short description, a missing one and the row-wrap behaviour are unchanged. Checked the old and new classes side by side in Edge on a static copy of the markup (header widths 120-1400px, with and without badge, long and short title): the title stays whole from 200px up where it was cut at every width below 900, and row height is identical. The `subtitle` slot (project page only) is untouched.
Files: `src/lib/components/shell/page-header.svelte` (shared by every page; the change is one class on the description).
Checks: eslint --max-warnings 0 and prettier --check, `pnpm check` (0 errors, 0 warnings). The repro script needs the real app; the tester should rerun `node .claude/qa/scripts/QA-203-204.mjs` there.

## Verification

2026-12-15. Mode: browser UI on http://localhost:1420 backed by the real DEV daemon :18421 (`pnpm dev:web`, no window, no CDP). Fixtures: throwaway "QA Verify ..." projects under the session scratchpad, all removed afterwards.

Ran `node .claude/qa/scripts/QA-203-204.mjs` and `QA-203-204-verify.mjs` at 1024x600 and 1280x800, with and without a run open; `QA-204-neighbours.mjs` measures the PageHeader h1 on 19 other pages at both sizes.

Result: fixed. "Action Runs" is whole (114/114 px) in all four states, including 1024x600 with the detail pane open, where the description now truncates first ("Every action r..."). Neighbours: every PageHeader title is whole (projects, audit, sync, create, logs, notifications, github, devices, documents, database, sdk x4, n8n workflows, ai/logs, deployments/new, tasks). The only "cut" h1 the sweep reported (/ai/logs, 1px) is an sr-only heading, not the PageHeader title ("AI Logs", 71/71).

After: `.claude/qa/shots/QA-204-after-title-whole-1024x600.png`, `QA-204-after-title-whole-run-open-1024x600.png`
