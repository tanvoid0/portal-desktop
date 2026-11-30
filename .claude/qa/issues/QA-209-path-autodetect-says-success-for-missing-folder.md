---
id: QA-209
title: "New project says \"auto-detected successfully\" for a folder that does not exist"
status: open
severity: major
kind: ux
area: projects/create
mode: tauri
found: 2026-11-30
---

## Use case

Add my first project by typing or pasting its folder path.

## Steps

1. New Project. Type a path that does not exist, e.g. `C:/QA Nope/folder-that-does-not-exist`, press Tab.
2. Notice the banner. Replace the path with a real project folder, press Tab.

## Expected

The Path field says the folder does not exist. Correcting the path re-reads the folder and replaces anything auto-filled from the wrong one.

## Actual

A large green "Success - Project properties auto-detected successfully!" banner, and Project Name is filled with "Folder That Does Not Exist". Nothing was detected. After correcting the path nothing re-runs: the name from the bad path stays. The banner also pushes the whole form down while you are filling it in.

Principle: feedback must be truthful and sit next to the thing it is about.

## Evidence

`.claude/qa/shots/QA-209-before-success-for-missing-folder.png`, `.claude/qa/shots/QA-209-before-stale-name-after-correcting-path.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
