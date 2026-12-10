---
id: QA-381
title: "Overview: the Test row's Failed state is gone after View output and Back (state lives only while the page is open)"
status: needs-decision
severity: minor
kind: ux
area: projects/[id] (Overview)
mode: tauri
found: 2026-12-10
---

## Use case

Run Test, see it failed, follow "View output" to read why, go back and fix, come back to the Overview.

## Steps

1. Overview > Test > Run on a project whose test fails (fixture "QA run details"). Row shows Failed, View output and "Last run failed: ...".
2. Click View output (opens `/pipeline-runs/<id>`), then browser Back (or leave to Projects and return).

## Expected

Undecided, see below. The row keeps saying the last Test run failed until the next Run, as the QA-214 fix text says ("until the next Run").

## Actual

Back on the Overview the Test row is plain again: no Failed badge, no View output, no "Last run failed" line. The failure now exists only in Actions > History and in the Action Runs page. Reproduced twice (once via View output + Back, once via Projects list and back).

Why needs-decision: the state is a `$state` field of `ProjectDetailState`, created per page visit (`failedRuns` in `src/lib/domains/projects/state/projectDetail.svelte.ts`, instance in `src/routes/projects/[id]/+page.svelte`), so it dies with the page. Before the QA-214 fix there was no trace at all, so this is not a regression. Options: keep it as is (the toast and the run page are the record), or derive the row's Failed state from the newest run of that command in that folder (the 5 s recent-runs poll the fix already has), which would also survive an app restart. A product call on how long "last run failed" should be remembered.

## Evidence

`.claude/qa/shots/QA-381-before-failed-row-forgotten-after-back-2.png` (Overview after Back: Test row without Failed). Probe output: `1. after the failing Run: ... Failed View output ... Last run failed: Exit code 1 ...` then `3. back on the Overview: Test — checks that the code still works Run npm test -- --qa-edited`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-381.mjs` (fixture from `QA-214-218-setup.mjs`).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
