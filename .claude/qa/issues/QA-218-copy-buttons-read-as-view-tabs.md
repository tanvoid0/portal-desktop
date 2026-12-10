---
id: QA-218
title: "Run details \"Command\" and \"Output\" buttons are copy buttons but read as view switches"
status: verified
severity: polish
kind: copy
area: pipeline-runs, projects/[id] (History)
mode: tauri
found: 2026-11-30
---

## Use case

Find the output.

## Steps

1. Open a run. Look at the buttons next to Re-run and Run in terminal. Hover Output.

## Expected

"Copy command" and "Copy output" (the row right-click menu already uses exactly those words).

## Actual

Labels are "Command" and "Output" with a small two-pages icon and no tooltip. I expected them to show the command or the output.

Principle: label buttons with a verb.

## Evidence

`.claude/qa/shots/QA-218-before-command-output-labels.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the two copy buttons were labelled with the noun ("Command", "Output") and had no tooltip.
Fix: labels "Copy command" and "Copy output" (the row menu's words) plus a title on each.
Files: src/lib/domains/actions/components/ActionRunDetail.svelte.
Checks: prettier --check, eslint --max-warnings 0 and check-shadcn-ui on the touched files; `pnpm check` 0 errors / 0 warnings; vitest src/lib/domains/actions green (new tests in failure.test.ts, runOutput.test.ts); cargo test execution_service:: (24 passed) and cargo clippy --all-targets -D warnings for portal-core, run on a scratch copy with database_explorer/mongo.rs at HEAD (another session's uncommitted mongo.rs does not compile right now). Not run live: no dev instance was allowed, so the tester should re-check in the app.

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11)

Ran `QA-216-217-218-view.mjs` (run page) and `QA-217-218-history-pane.mjs` (History pane, light and dark, 1024/1280/1920): the buttons next to Re-run and Run in terminal read "Copy command" and "Copy output" (same words as the row menu), with the copy icon and a tooltip (`title` "Copy the command to the clipboard" / "Copy the run's output to the clipboard"). Clicking each gives feedback: toasts "Command copied" and "Output copied". Row of four buttons fits at 1024 (second line at the narrow pane). Shots `.claude/qa/shots/QA-216-after-test-js-run-details-1280.png`, `QA-217-after-history-pane-long-path-1024.png`.

Result: verified.
