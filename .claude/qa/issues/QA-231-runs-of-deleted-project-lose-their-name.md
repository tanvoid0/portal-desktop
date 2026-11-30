---
id: QA-231
title: "After a project is deleted its Action Runs stay, with nothing saying which project they were"
status: open
severity: minor
kind: ux
area: pipeline-runs
mode: tauri
found: 2026-11-30
---

## Use case

Look through run history later.

## Steps

1. Run some actions, delete the project, open Action Runs.

## Expected

Rows keep the project or folder name, marked as removed, or are removed with the project.

## Actual

Rows that read "QA Shop npm run test" now read just "npm run test", in a list described as "Every action run across your projects". With two removed projects they would be indistinguishable.

Principle: history keeps its identity.

## Evidence

`.claude/qa/shots/QA-231-before-run-with-project-name.png`, `.claude/qa/shots/QA-231-before-runs-without-project-name.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
