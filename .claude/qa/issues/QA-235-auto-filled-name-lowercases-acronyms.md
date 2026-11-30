---
id: QA-235
title: "The auto-filled project name turns folder \"QA Notes\" into \"Qa Notes\""
status: open
severity: polish
kind: copy
area: projects/create
mode: tauri
found: 2026-11-30
---

## Use case

Accept the suggested project name.

## Steps

1. New Project, type the path of a folder named `QA Notes`, Tab.

## Expected

The folder name as written (at least keep existing capitals).

## Actual

Project Name is "Qa Notes". "API", "AI" and "UI" folders would be mangled the same way.

Principle: do not rewrite what the user wrote.

## Evidence

`.claude/qa/shots/QA-235-before-acronym-lowercased.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
