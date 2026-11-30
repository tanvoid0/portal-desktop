---
id: QA-214
title: "A failed or stopped Run on the project Overview is explained only by a toast (raw output, or \"Start failed\" for a stop)"
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
