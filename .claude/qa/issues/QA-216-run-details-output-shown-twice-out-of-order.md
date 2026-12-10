---
id: QA-216
title: "Run details shows the same output twice, with the error lines ahead of the lines that ran first"
status: reopened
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11)

Half 1 (shown twice) holds, half 2 (order) does not. The dev exe (D:\build\cargo\portal-desktop-instance-2\debug\portal_desktop.exe, built 08:11) is newer than execution_service.rs (08:03), and the stored logs show the single-writer behaviour (the first lines are interleaved, which per-stream 250 ms batches could never give), so this is the new code and not a stale build.

**Duplicate: fixed.** Failed runs of the fixture (`npm run test`, a 40-line interleaved run, a 3000-line run, a 20000-line flood; Run details at 1280) each show one "Output" box and no red error box above it; the run's `error` ("Exit code 1" + last lines) is not repeated. A step that exits non-zero with no output shows "No output captured." and no box. Path and buttons: see QA-217 / QA-218.

**Order: still wrong, intermittently.** Fixture scripts write numbered lines with `fs.writeSync` to fd 1 (O..., odd) and fd 2 (E..., even) a few ms apart, so the true order is known; stored output read with `get_script_execution`.
1. `node .claude/qa/scripts/QA-216-run.mjs "QA run details" "QA Mix Ok"` (40 lines, 3 ms apart, exit 0): stored order `1 2 3 4 5 6 8 10 ... 40 7 9 11 ... 39`. Lines 1-6 are right, then the stdout reader stalls and all remaining stderr lines are stored first. "QA Mix Fail" in the long-path project and "QA Long Fail" (3000 lines): same, `first out-of-order tag` found each time. Screenshot of the stored log in Run details: `.claude/qa/shots/QA-216-after-interleaved-run-still-out-of-order-1280.png` (O00001, then E00002 ... E00038, then O00003 ...); also `QA-217-after-long-path-run-details-1920.png` (E00040 and the FAIL line wedged between stdout lines).
2. `QA-216-probe-order.mjs 40:3 40:3 40:20 40:100 40:300` (lines:gap ms): 3 ms gap: 2 and 3 order breaks; 20 ms gap: 3 breaks; 100 ms and 300 ms gaps: 0. So the readers lag the writer by tens of ms and the stored order depends on which stream is read first.
3. The original shape, `QA-216-probe-testjs.mjs` (stdout "running 2 tests" and "ok 1", then stderr "FAIL ..." and "expected 120, got 100", then stdout, 5 ms apart): `npm run test` stored out of print order in 4 of 19 runs (including the Overview Run whose Run details shot is `QA-216-after-test-js-run-details-1280.png`: "> node test.js", FAIL, expected, running 2 tests, ok 1, ran 2 tests), `node test.js` in 2 of 20. Every wrong run has the stderr lines ahead of the earlier stdout lines, i.e. the original symptom (FAIL before "running 2 tests") is back for roughly one run in five here.
4. Flood (`QA Flood Fail`, 20000 lines, no gap): finishes, no hang, no duplicates, log capped to the last 2000 lines; order not expected there.

The PC was busy (CPU 20-60 %, RAM 75-92 %), which widens the reader lag, but the same fixtures are in order only when the writer pauses 100 ms or more between lines, which real test runners do not. Likely cause (not confirmed in code): two reader tasks race, each putting lines on the queue when it gets to them; the queue keeps arrival order but arrival is not print order. Reading both streams through one OS pipe (as a terminal does) would fix the cause instead of narrowing the window; that is the coder's call. Re-verify with `QA-216-probe-testjs.mjs "npm run test" 20` (expect 0 wrong) and `QA-216-run.mjs "QA run details" "QA Mix Ok"` (expect `ascending=true`).
