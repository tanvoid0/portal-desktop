---
id: QA-392
title: 'External drive: after a bulk copy, a row that was just copied says "Copy / update selected skips this project", and two summary lines disagree'
status: verified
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

Verified.

Date: 2026-12-19. Mode: dev:web with the Tauri transport faked in the page (see QA-391.md for how; the real DriveSync.svelte and driveSyncText.ts ran, the drive and backend were canned). Six fixtures like the issue's mix: never copied, in sync, PC newer (apply answers pendingRemovals first), drive newer, diverged, folder in use.

Steps:
1. Tick all six. Toolbar read "6 selected" and "2 of 6 can be copied: 1 already in sync, 1 with the drive folder already in use, 1 needs Update this PC, 1 needs Merge into this PC or Overwrite drive" (QA-392-before-run-selection.png).
2. Press "Copy / update selected (2)". The "Delete drive-only git data" confirm appeared for the PC-newer one; Cancel.
3. Read the page and toast (QA-392-after-bulk-run.png).

Saw:
- Only one summary line now: "Finished 2 of 2. 1 with problems (see the rows). Not copied: 1 already in sync, ..." (same in the toast). The live selection line ("N of 6 can be copied") is hidden while a run summary shows. No two sentences with different numbers.
- The copied row reads "In sync" then "Copied 27 files (26.3 KB) to Q:\build\...\QA drive a never copied"; the "skips this project" line is gone from it. The cancelled row shows its own "Not updated: drive-only git data would be deleted." and no skip line.
- Rows not run (in sync, drive newer, diverged, folder in use) keep their "skips this project" lines, which is correct for the next run. The button count dropped to (1).

Not covered: real drive and real copy; un-ticking a row to see the summary clear (the fix sets job.summary='' in toggle(); not exercised); the "Stopped after" variant.

Screenshots: QA-392-before-run-selection.png, QA-392-after-bulk-run.png.

Second pass 2026-12-19, same stubbed setup as QA-391 (real window over CDP, stubbed `drive_sync_*` calls): after a bulk run there is one summary line; the copied row reads "In sync / Copied 3 files" with no skip line. Still not seen against a real drive; notes: `qa-batch-12-notes\D.md`.
