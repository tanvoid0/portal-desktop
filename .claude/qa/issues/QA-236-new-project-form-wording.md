---
id: QA-236
title: "New project form: an unexplained \"Sync\" button, and help text that sounds like it creates a folder"
status: open
severity: polish
kind: copy
area: projects/create
mode: tauri
found: 2026-11-30
---

## Use case

Add an existing project.

## Steps

1. New Project.

## Expected

"Re-detect" (the word the project page uses for the same job) and "Choose your existing project folder".

## Actual

A greyed "Sync" button at the top of Basic Information, next to a sidebar item also called Sync that pushes git repos. The help text "Select the directory where your project will be located" suggests Portal will create something there.

Principle: one word per action; describe what actually happens.

## Evidence

`.claude/qa/shots/QA-236-before-sync-button-and-help-text.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
