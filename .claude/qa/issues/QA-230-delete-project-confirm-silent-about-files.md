---
id: QA-230
title: "Delete project confirm does not say whether my files are deleted"
status: open
severity: minor
kind: copy
area: projects
mode: tauri
found: 2026-11-30
---

## Use case

Remove a project from the list without losing code.

## Steps

1. Projects list, right-click a project, Delete.

## Expected

"Remove X from Portal? Files in <folder> are not touched." (Task-run delete already explains its consequence.)

## Actual

Only "Delete project - Are you sure you want to delete \"QA Notes\"?". A developer cannot tell whether this deletes the folder, and would hesitate. (Checked afterwards: the files were left on disk.)

Principle: destructive confirms state scope.

## Evidence

`.claude/qa/shots/QA-230-before-delete-project-no-scope.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
