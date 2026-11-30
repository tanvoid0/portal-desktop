---
id: QA-234
title: "Project list rows show a bare \"never\" (tooltip: \"stale\")"
status: open
severity: polish
kind: copy
area: projects
mode: tauri
found: 2026-11-30
---

## Use case

Understand my project list.

## Steps

1. Add a project, look at its row, hover the word.

## Expected

"No activity yet" or "Never opened", whichever is meant.

## Actual

"never", with no noun. The tooltip says "stale", which sounds like a problem with a project I added seconds ago. It still said "never" after I had run actions in it.

Principle: labels are complete thoughts.

## Evidence

`.claude/qa/shots/QA-234-before-never-label.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
