---
id: QA-214
title: "A failed or stopped Run on the project Overview is explained only by a toast (raw output, or \"Start failed\" for a stop)"
status: verified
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11)

Fixture: project "QA run details" (D:\build\qa-fixtures\qa-rundetails, scripts in `.claude/qa/scripts/QA-214-218-setup.mjs`); Test = `npm run test` -> `node test.js`, prints on stdout and stderr, exit 1. Reran `node .claude/qa/scripts/QA-214.mjs`, `QA-214-row-state2.mjs`, `QA-214-stop.mjs`, `QA-214-narrow.mjs`.

- Overview > Test > Run: the toast is now "Test failed / Exit code 1 · FAIL total price includes tax / [View output]" (no raw output) and dismisses itself after ~8 s. The Test row shows a red "Failed" badge, "View output" and "Last run failed: Exit code 1 · FAIL total price includes tax" under the command; the row keeps them after the toast is gone. "View output" opens `/pipeline-runs/<id>`. Shot: `.claude/qa/shots/QA-214-after-failed-run-toast-and-row.png`.
- Keyed by project: after failing in "QA run details", the same command row in the other fixture project shows no Failed.
- Retires: when the command text is edited (`npm test` -> `npm test -- --qa-edited`, shot `QA-214-after-edit-retires-failed-row.png`); when a later passing run of the same command in the same folder exists (started by API, row cleared within the 5 s poll); on the next Run and after a passing Run ("Test completed" toast, Failed gone, `QA-214-after-passing-run-clears-failed-row.png`).
- Stop half: gave the fixture a `dev` script (`node serve.js`, never exits). Start > Run > Stop from the row (confirm "Stop Start?") and from the top bar stop button (confirm "Stop npm run dev in QA run details?"): both show only the toast "Run stopped"; no red "Start failed", no Failed on the row; no `node` process left behind. Shots `QA-214-after-start-running-before-stop.png`, `QA-214-after-stop-no-start-failed.png`, `-2` variants for the top bar.
- 1024x600 and 1920x1080: row fits, no sideways scroll (`QA-214-after-failed-row-1024.png`, `-1920.png`). At 1024 the Failed badge + View output squeeze the row's label into a 5-line column: filed as QA-383.
- Not part of this fix, filed separately: the row forgets the failure once you leave the project page (QA-381).

Result: verified.
