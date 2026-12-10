---
id: QA-372
title: "Drive sync: a Diverged row says \"PC has changes the drive lacks\" when this PC has none"
status: fixing
severity: minor
kind: copy
area: projects/drive-sync
mode: tauri
found: 2026-12-07
---

## Use case

Decide between "Merge into this PC" and "Overwrite drive" after another PC's unfinished copy.

## Steps

1. Copy a project to the drive, mark the copy unfinished by another PC, and edit one file in the
   drive copy only (or add only a tag or branch there). Leave this PC untouched.

## Expected

The row says only what is true: the drive holds something this PC lacks.

## Actual

"Diverged: PC has changes the drive lacks, drive has 1 file the PC lacks". With only a tag or
branch on the drive: "PC has changes the drive lacks, drive has changes the PC lacks". This PC has
no changes in any of these. The claim pushes toward "Overwrite drive", which deletes the drive's
work.

Where (from code): `DriveSync.svelte` `describe()`, the `diverged` case falls back to "changes" for
a side whose commit and file counts are both zero.

## Evidence

`.claude/qa/shots/QA-372-before-diverged-says-pc-has-changes.png`

## Repro

`QA-240.mjs` cases 2, 3 and 6 print the row (see `drive-sync-folder.mjs` for the folder-drive setup).

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
