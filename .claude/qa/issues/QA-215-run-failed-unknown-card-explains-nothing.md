---
id: QA-215
title: "The Actions failure card says only \"Run failed / unknown / Diagnose & fix\""
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
