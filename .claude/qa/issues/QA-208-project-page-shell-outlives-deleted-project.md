---
id: QA-208
title: Opening a project page starts a shell in its folder that stays after the project is deleted and keeps the folder locked
status: open
severity: minor
kind: bug
area: projects / terminal
mode: tauri
found: 2026-11-30
---

## Use case

Look at a project, remove it from Portal, then delete or move its folder.

## Steps

1. Create a project on an empty folder and open `/projects/<id>` (overview; do not click Terminal).
2. Delete the project (here via `delete_project`).
3. Delete the folder in the file system.

## Expected

No shell is left behind (or none is started until the Terminal tab is opened), and the folder can
be deleted.

## Actual

Visiting the overview adds a tab "<name> Terminal 1" with a live `processId` to the persisted
terminal state. It survives the project's deletion, is not shown on `/terminal` (only the global
tab is), and removing the folder fails with EBUSY until the app restarts. Calling
`kill_terminal_process` with that tab's processId returned without error, yet the folder stayed
locked and a PowerShell child of the app, started 5s after the folder was made, was still
running (matched by time; Windows does not expose its cwd).

## Evidence

`.claude/qa/shots/QA-208-before-terminal-tab-of-deleted-project.png` (only the global tab is
visible), repro output `folder removable: EBUSY`.

## Repro

`node .claude/qa/scripts/QA-208.mjs` (own temp project; leaves one locked empty temp folder
until the app restarts)

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
