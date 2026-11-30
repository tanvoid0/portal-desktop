---
id: QA-216
title: "Run details shows the same output twice, with the error lines ahead of the lines that ran first"
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
