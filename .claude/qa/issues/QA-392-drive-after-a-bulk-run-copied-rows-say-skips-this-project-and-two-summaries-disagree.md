---
id: QA-392
title: 'External drive: after a bulk copy, a row that was just copied says "Copy / update selected skips this project", and two summary lines disagree'
status: fixed
severity: minor
kind: ux
area: projects/sync (External drive)
mode: tauri
found: 2026-12-10
---

## Use case

Select several projects, press "Copy / update selected", then read what happened.

## Steps

1. External drive tab. Tick: a never-copied project, an in-sync one, a PC-newer one, a drive-newer one, a diverged one and one
   with its folder in use (the QA-221 mix, fixtures a, b, c, d, e, j). The line beside "N selected" reads
   `2 of 6 can be copied: 1 already in sync, 1 with the drive folder already in use, 1 needs Update this PC, 1 needs Merge into this PC or Overwrite drive`.
2. Press "Copy / update selected (2)". (The PC-newer fixture has git data only on the drive, so the run stops at the
   "Delete drive-only git data" confirm; press Cancel.)
3. Read the page and the toast.

## Expected

After the run, the page does not contradict itself: the rows that were copied read as copied, the selection line is not a second,
different "not copied" list under the run's own summary.

## Actual

Stacked, from top to bottom:

- `1 of 6 can be copied: 2 already in sync, 1 with the drive folder already in use, 1 needs Update this PC, 1 needs Merge into this PC or Overwrite drive` (the live selection line, recounted after the run)
- `Finished 2 of 2. 1 with problems (see the rows). Not copied: 1 already in sync, 1 with the drive folder already in use, 1 needs Update this PC, 1 needs Merge into this PC or Overwrite drive` (the run summary, counted before the run, also in the toast)

Two near-identical sentences with different numbers ("2 already in sync" vs "1 already in sync").

On the project that was just copied (fixture a) the row reads, in order: `In sync`, `Copy / update selected skips this project: already in sync`,
`Copied 27 files (26.3 KB) to Q:\build\qa-fixtures\drive\QA drive a never copied`. A reader sees "skips this project" directly above
"Copied 27 files". Every ticked row stays ticked after the run, so each copied row keeps a skip line that is true only for the
next run.

Cause (from code): `skipReason()` and `summarizeSelection()` in `utils/driveSyncText.ts` are recomputed from the live status after
each copy; `copyAll()` in `DriveSync.svelte` keeps the selection (`selected`) and shows `job.summary` beside it.

## Evidence

`.claude/qa/shots/QA-392-before-bulk-run-summary-and-selection-line-disagree.png` (1280x800, light, build 069a450c). The run itself:
`.claude/qa/shots/QA-221-after-bulk-running-1280-3.png`.

## Repro

`CDP_PORT=9223 QA_DSHARNESS=... QA_DRIVE_WORK=... node .claude/qa/scripts/QA-drive-multi-verify.mjs bulk` (after
`QA-drive-multi.mjs setup|prepare`; folder-drive harness) prints both lines and takes the screenshots.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
