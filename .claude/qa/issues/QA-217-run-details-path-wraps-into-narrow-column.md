---
id: QA-217
title: "Run details wraps the folder path into a narrow column and pushes the output off screen"
status: open
severity: polish
kind: ux
area: pipeline-runs, projects/[id] (History)
mode: tauri
found: 2026-11-30
---

## Use case

Read a run at a small window size.

## Steps

1. Open a run of a project with a long folder path, window 1024x600.

## Expected

Path on one truncated line (full on hover) across the whole pane.

## Actual

The path shares a row with the status badge and icons and wraps over about a dozen lines (six at 1280x800). Command and output start below the fold.

Principle: hierarchy; secondary metadata must not outweigh the content.

## Evidence

`.claude/qa/shots/QA-217-before-path-column-1024.png`, `.claude/qa/shots/QA-217-before-path-column-1280.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
