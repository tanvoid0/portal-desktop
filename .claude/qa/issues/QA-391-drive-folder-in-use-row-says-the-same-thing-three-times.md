---
id: QA-391
title: 'External drive: a "folder in use" row says the same thing three times, in two different path spellings'
status: fixed
severity: polish
kind: copy
area: projects/sync (External drive)
mode: tauri
found: 2026-12-10
---

## Use case

Find out why "Copy to drive" is greyed out for a project that is not on the drive yet, and what to do.

## Steps

1. External drive tab, a drive chosen. A project that is not on the drive, whose mirror folder already exists on the drive
   with files Portal did not put there (fixture: a plain folder `build/qa-fixtures/drive/QA drive j folder in use` holding one
   file, no manifest entry).
2. Read the row. Tick its checkbox and read it again.

## Expected

The reason once, in one spelling of the path (the full `Q:\...` one the other rows use), and the way out once.

## Actual

Three lines, one meaning:

1. `Cannot copy: Q:\build\qa-fixtures\drive\QA drive j folder in use already exists on the drive and Portal did not create it. Move or rename it first.`
2. `Not on drive · build/qa-fixtures/drive/QA drive j folder in use on the drive has files Portal did not put there` (the backend `note`, shown after the state, in the `/` spelling without the drive letter)
3. once the row is ticked: `Copy / update selected skips this project: its folder on the drive already exists and Portal did not create it. Move or rename it first`

Lines 1 and 2 are on screen at all times, line 3 joins them when ticked, so the "Move or rename it first" advice also appears
twice. The button tooltip repeats line 1 a fourth time.

Where (from code): `DriveSync.svelte` renders `destinationLine()` (which for a blocked row returns `blockedLine()`) and then
`describeDetails()`, which appends `s.note`; `drive_sync.rs` sets that note for `FolderOccupied::NotPortals`
(`"{key} on the drive has files Portal did not put there"`) as well as the `folder_occupied` flag. The note is now redundant
with the flag for `notPortals`.

Principle (impeccable, hierarchy): say a thing once, where the eye lands; repeated lines with different path spellings make the
reader wonder whether they are two different problems.

## Evidence

`.claude/qa/shots/QA-391-before-folder-in-use-row-says-it-three-times.png` (row "QA drive j folder in use", ticked, build 069a450c).
Same row unticked: `.claude/qa/shots/QA-206-after-folder-in-use-and-missing-1280.png`. Found while verifying QA-206.

## Repro

`CDP_PORT=9223 QA_DSHARNESS=... QA_DRIVE_WORK=... node .claude/qa/scripts/QA-drive-multi.mjs setup` then
`node .claude/qa/scripts/QA-drive-multi-dump.mjs` prints the row's lines (folder-drive harness; fixture j).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
