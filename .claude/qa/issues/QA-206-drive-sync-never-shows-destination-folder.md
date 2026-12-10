---
id: QA-206
title: Drive sync never says which folder on the drive a project is copied to
status: fixing
severity: minor
kind: ux
area: projects/sync (External drive)
mode: tauri
found: 2026-11-30
---

## Use case

Before pressing "Copy to drive" (which writes `.env` files in plain text) or "Overwrite drive",
check where the files will go; afterwards, find the copy.

## Steps

1. Projects > Sync > External drive, pick a drive.

## Expected

Each row, or at least the confirm and the result, names the destination, e.g.
`D:\Users\…\my-app`.

## Actual

Rows show only the PC path and a state. Neither "Not on drive", the synced states, the
Overwrite confirm nor the "Copied N files" line names a folder. The mirror-the-same-path rule is
not stated anywhere on the page. `DriveProjectStatus.driveFolder` is returned and not rendered
(`DriveSync.svelte`).

## Evidence

`.claude/qa/shots/QA-206-before-no-destination-shown.png` (fake backend, every status carries a
driveFolder), `.claude/qa/shots/sweep-drive-sync-real-status.png` (real drive, read only),
`.claude/qa/shots/sweep-drive-sync-overwrite-confirm.png`

## Repro

`node .claude/qa/scripts/sweep-drive-sync-ui.mjs` (fake backend, nothing is written)

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
