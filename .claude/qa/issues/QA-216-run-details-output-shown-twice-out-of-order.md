---
id: QA-216
title: "Run details shows the same output twice, with the error lines ahead of the lines that ran first"
status: fixed
severity: minor
kind: ux
area: pipeline-runs, projects/[id] (History)
mode: tauri
found: 2026-11-30
---

## Use case

Read what a failed run printed.

## Steps

1. Open any failed run whose script prints to both stdout and stderr.

## Expected

One log, in the order the program printed it, with the error highlighted.

## Actual

A red box and an "Output" box carry the same text. In both, "FAIL ... expected 120, got 100" appears before "> node test.js / running 2 tests", so the log reads as if the test failed before it started. I could not tell whether the two boxes differ without comparing them line by line.

Principle: do not make the reader reconcile two copies of the same thing.

## Evidence

`.claude/qa/shots/QA-216-before-output-twice.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause, two parts. (1) Duplicate: a failed action run's `error` is "Exit code N" plus the last 8 lines of its output (`action_failure_message`), and Run details printed that red box above the full Output. (2) Order: stdout and stderr are read by two tasks that each batched lines for 250 ms and saved on their own timer, so one stream's batch could be stored ahead of the other stream's earlier lines (npm banner `> node test.js` landed after the FAIL lines). Live events were in order; only the stored log was not.
Fix: (1) `runErrorNote` drops the error lines the output already shows and the "Exit code N" line the status badge shows; the red box now appears only when the error says something the output does not (timeout, missing folder, "Stopped by user", no output). (2) Rust: one log writer per step fed by a bounded queue from both readers, so lines are stored in the order they were read (execution_service.rs: `spawn_log_writer`, `LogReader.lines`; new test `stdout_and_stderr_lines_are_stored_in_arrival_order`). Runs stored before this keep their old order. I did not add per-line highlighting of the error in the output; the failed badge and exit code carry that. Owner call if you want it.
Files: src/lib/domains/actions/runOutput.ts (`runErrorNote`, tests), src/lib/domains/actions/components/ActionRunDetail.svelte, src-tauri/portal-core/src/domains/projects/pipelines/services/execution_service.rs.
Checks: prettier --check, eslint --max-warnings 0 and check-shadcn-ui on the touched files; `pnpm check` 0 errors / 0 warnings; vitest src/lib/domains/actions green (new tests in failure.test.ts, runOutput.test.ts); cargo test execution_service:: (24 passed) and cargo clippy --all-targets -D warnings for portal-core, run on a scratch copy with database_explorer/mongo.rs at HEAD (another session's uncommitted mongo.rs does not compile right now). Not run live: no dev instance was allowed, so the tester should re-check in the app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
