---
id: QA-220
title: "The project \"Backup\" tab backs up only .env files and does not point to the external drive copy"
status: open
severity: minor
kind: ux
area: projects/[id] (Backup)
mode: tauri
found: 2026-11-30
---

## Use case

"I want to keep a copy of my project on an external drive."

## Steps

1. Open the project. Click Backup (the obvious word). Also check More.

## Expected

Either the tab is named "Env backup", or it links to "Copy this project to a drive".

## Actual

Only "Env file backup". No .env files here, so both backup and restore buttons are disabled. Nothing says a whole-project copy exists. It lives at Projects > Sync > External drive, three levels under a word ("Sync") I associate with git, on a page whose subtitle is "Back up env files, then pull and push every repo". More has no drive entry either.

Principle: information scent; the label that matches the goal should lead to it.

## Evidence

`.claude/qa/shots/QA-220-before-backup-tab-env-only.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
