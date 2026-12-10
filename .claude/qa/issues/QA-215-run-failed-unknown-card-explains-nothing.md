---
id: QA-215
title: "The Actions failure card says only \"Run failed / unknown / Diagnose & fix\""
status: fixed
severity: minor
kind: ux
area: projects/[id] (Actions)
mode: tauri
found: 2026-11-30
---

## Use case

Run the CI workflow and learn what broke.

## Steps

1. Project with a failing test. Actions > CI > Run. Wait for it to finish.

## Expected

"CI failed at Test (exit 1)" with the first error line, and a note that Diagnose & fix starts an AI agent that may edit files.

## Actual

A full-width card with "Run failed", a badge reading "unknown" and a Diagnose & fix button. It names no workflow, step, command or error. "unknown" reads as "we do not know what happened", although the step graph below does. Nothing says what Diagnose & fix will do, so I did not dare press it.

Principle: an error state answers what, where and what next.

## Evidence

`.claude/qa/shots/QA-215-before-run-failed-unknown.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: DoctorFailureCard had a fixed title "Run failed", a badge of the raw `kind` ("unknown" for any app-code failure) and a Diagnose & fix button with no explanation, although the failure already carries the target, step, exit code and output tail.
Fix: the card title is now "<Workflow> failed at <Step> (exit N)" (or "<Step> failed (exit N)" for one action; catalog names, ids until the catalog loads), the line under it is the hint when the failure is classified, else the first error line of the output. The badge shows only for recognised kinds ("Environment", "Action setup"); "unknown" is gone. A note under the buttons says Diagnose & fix starts an AI agent in the project folder that may edit files and then re-runs the action, and you review the changes in Coder. The note and the button tooltip are left off `environment` failures, because `diagnose` never reaches the agent for those (it only reports the hint).
Files: src/lib/domains/actions/components/DoctorFailureCard.svelte, ProjectActionsPanel.svelte, src/lib/domains/actions/state/projectActions.svelte.ts (`shownFailureSummary`), src/lib/domains/actions/failure.ts (`summarizeFailure`, `firstErrorLine`; tests in failure.test.ts).
Checks: prettier --check, eslint --max-warnings 0 and check-shadcn-ui on the touched files; `pnpm check` 0 errors / 0 warnings; vitest src/lib/domains/actions green (new tests in failure.test.ts, runOutput.test.ts); cargo test execution_service:: (24 passed) and cargo clippy --all-targets -D warnings for portal-core, run on a scratch copy with database_explorer/mongo.rs at HEAD (another session's uncommitted mongo.rs does not compile right now). Not run live: no dev instance was allowed, so the tester should re-check in the app.

Also (review follow-up, commit 06031156): a step that printed nothing no longer repeats "Exit code N" as the first error line. An action run alone whose fanned-out node failed is headed "<Node> failed (exit N)".

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
