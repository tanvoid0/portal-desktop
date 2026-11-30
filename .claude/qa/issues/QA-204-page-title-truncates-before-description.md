---
id: QA-204
title: Page title is cut to "A..." while its description keeps the width (Action Runs)
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
