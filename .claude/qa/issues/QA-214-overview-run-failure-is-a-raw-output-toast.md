---
id: QA-214
title: "A failed or stopped Run on the project Overview is explained only by a toast (raw output, or \"Start failed\" for a stop)"
status: fixed
severity: minor
kind: ux
area: projects/[id] (Overview)
mode: tauri
found: 2026-11-30
---

## Use case

Find out why Test failed.

## Steps

1. Project with a failing `test` script. Overview > Test > Run.
2. Separately: Start a server, stop it with the top bar X.

## Expected

The row shows failed with a "View output" link. A run I stopped is reported as stopped, not failed.

## Actual

A tall toast of raw output with line breaks removed, leading with an unrelated npm warning, the real FAIL line in the middle. It stays until closed, follows you to other pages and covers Open in editor and More. The Test row itself shows nothing, before or after. Stopping a run toasts both "Run stopped" and a red "Start failed". QA-155 shortened this toast for the Actions panel only.

Principle: errors say what happened in plain words and where to look next.

## Evidence

`.claude/qa/shots/QA-214-before-raw-output-toast.png`, `.claude/qa/shots/QA-214-before-stop-reported-as-start-failed.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the Overview Run (`ProjectDetailState.handleRunCommand`) toasted the failed step's whole `error` text ("Exit code N" + the last output lines, newlines flattened) with no duration, and put nothing on the row. The stop half was already fixed by b084cdd2 (a cancelled step is logged, not toasted; the stopper says "Run stopped"), so no red "Start failed" any more.
Fix: a failed Run now toasts "<Command> failed" with one line (`failureLine`: "Exit code 1 · FAIL total price includes tax"), auto-dismisses after 8 s and carries a "View output" action to `/pipeline-runs/<id>`. The row shows a red "Failed" badge, "View output", and a "Last run failed: ..." line under the command until the next Run (state keyed by project id + command, so it cannot show on another project).
Files: src/lib/domains/projects/state/projectDetail.svelte.ts, src/lib/domains/projects/components/ProjectCommands.svelte, src/lib/domains/projects/utils/projectCommandRunner.ts (FailedRun type), src/routes/projects/[id]/+page.svelte (prop), src/lib/domains/actions/failure.ts (`firstErrorLine`, `failureLine`).
Also: the Actions panel's failed-run toast (QA-155) now uses the same `failureLine`, so it also names the first error line, not just the exit code.
Checks: prettier --check, eslint --max-warnings 0 and check-shadcn-ui on the touched files; `pnpm check` 0 errors / 0 warnings; vitest src/lib/domains/actions green (new tests in failure.test.ts, runOutput.test.ts); cargo test execution_service:: (24 passed) and cargo clippy --all-targets -D warnings for portal-core, run on a scratch copy with database_explorer/mongo.rs at HEAD (another session's uncommitted mongo.rs does not compile right now). Not run live: no dev instance was allowed, so the tester should re-check in the app.

Also (review follow-up, commit 06031156): the row's Failed state retires when the command text is edited, or when a later passing run of the same command in the same folder appears in the recent runs (polled every 5 s while a failure is shown).

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
