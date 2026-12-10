---
id: QA-215
title: "The Actions failure card says only \"Run failed / unknown / Diagnose & fix\""
status: verified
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11)

Reran `node .claude/qa/scripts/QA-215-332-333-run.mjs "QA run details" "<item>" <shot prefix> 1280x800 1024x600` for three fixture items from the Actions catalog (`.portal/pipeline.yml` of the fixture project).

- Workflow "QA CI" (QA Lint ok, then QA Mix Fail exit 1): card title "QA CI failed at QA Mix Fail (exit 1)", line "FAIL mix.js finished with errors", no "unknown" badge, buttons "Diagnose & fix", and the note "Diagnose & fix starts an AI agent in this project's folder. It may edit files, then runs the action again; you review the changes in Coder." Same at 1024x600, no overflow. Shots `QA-215-after-workflow-failure-card-1280-2.png`, `QA-215-after-workflow-failure-card-1024-2.png`. The failing step's Run details in History has one Output box and no separate red error box (checked in the DOM at 1024 and 1920; my shots of that pane scrolled past it, so none is cited).
- Action "QA Silent Fail" (exits 3, prints nothing): title "QA Silent Fail failed (exit 3)", no repeated "Exit code 3" line, Run details says "No output captured." Shot `QA-215-after-silent-step-card-in-view-1280.png`.
- Action "QA Env Fail" (pnpm lockfile text on stderr, exit 1): badge "Environment", title "QA Env Fail failed (exit 1)", the hint, "Show output" collapsible, and no agent note (as designed: Diagnose only reports for environment failures). Shot `QA-332-after-hardcoded-hint-card-1280.png`.
- Not tested: a fanned-out node heading ("<Node> failed (exit N)"), the "Action setup" badge, the "Switch to npm" button (needs pnpm installed).
- Seen next to it, filed as QA-382: the toast for the same run says "qa-ci failed" (the id) while the card says "QA CI failed" (the name).

Result: verified.
