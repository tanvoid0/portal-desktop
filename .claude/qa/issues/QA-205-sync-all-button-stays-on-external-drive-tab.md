---
id: QA-205
title: On the External drive tab the main button is still "Sync all", which syncs git repos, not the drive
status: needs-decision
severity: minor
kind: ux
area: projects/sync
mode: tauri
found: 2026-11-30
---

## Use case

Mirror projects to the external drive.

## Steps

1. Projects > Sync > External drive.

## Expected

The primary action on the tab concerns the drive, or the git sync button is not shown there.

## Actual

The page header keeps the large primary "Sync all" button and the subtitle "Back up env files,
then pull and push every repo". It is the most prominent control on a tab about copying to a
drive, above "Copy / update selected". Pressing it starts env backup and git sync of every
project. Not pressed. From code (`routes/projects/sync/+page.svelte` `start()`), there is no
confirmation step beyond the vault unlock, and a snapshot password only when cloud sync is set up.

Why needs-decision: whether the header action is per-tab is a design call.

## Evidence

`.claude/qa/shots/QA-205-before-sync-all-on-drive-tab.png` (fake drive backend)

## Repro

Manual, view only.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
