---
id: QA-213
title: "Clicking the running command in the top bar opens Automation > Quick Run, which shows nothing about it"
status: verified
severity: major
kind: ux
area: shell (running bar)
mode: tauri
found: 2026-11-30
---

## Use case

See the output of the thing that is running.

## Steps

1. Start `npm run dev` from a project.
2. Click the blue "npm run dev" in the bar.

## Expected

The run details with live output for that command.

## Actual

Lands on Automation > Quick Run ("Pick any folder, queue blocks, and run"): empty queue, no mention of the running command, no output. The bar also reads "0% - action" with a bar that stayed at 0%, which means nothing for a server.

Principle: a link goes to the thing it names.

## Evidence

`.claude/qa/shots/QA-213-before-running-bar.png`, `.claude/qa/shots/QA-213-before-bar-opens-quick-run.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: `backgroundJobs.svelte.ts` start(): href for action runs was '/automation' (Quick Run) and percent fell back to 0 for actions. Fix: href is `/pipeline-runs/<id>` for every kind (that page renders ActionRunDetail with live output), and action runs show indeterminate progress instead of 0%.
Files: src/lib/domains/shared/jobs/backgroundJobs.svelte.ts.
Checks: pnpm check, pnpm lint.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Clicking the blue "npm run dev" in the bar opens /pipeline-runs/<id> and the page text contains the process output (`qa dev up`, `tick`). The bar shows an indeterminate progress bar and no "0%". Shot: `QA-213-after-name-opens-run.png`.
