---
id: QA-391
title: 'External drive: a "folder in use" row says the same thing three times, in two different path spellings'
status: verified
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

Reopened.

Date: 2026-12-19. Mode: dev:web, but the Drive tab is hidden there ("External drive sync is only in the Portal window"), so I faked the Tauri transport in the page (addInitScript: window.isTauri + a fake __TAURI_INTERNALS__.invoke that forwards real commands to /rpc and answers drive_sync_* with canned statuses; the drive is a fake "Q:\ QA Fake Stick"). Real DriveSync.svelte and driveSyncText.ts ran; the backend drive_sync code did NOT (no folder drive, no harness exe: D:/build/qa-harness is gone). Script: scratchpad qbulk.mjs. Fixtures: 6 projects "QA b10 ..." (deleted afterwards).

Steps:
1. External drive tab, row with state notOnDrive, folderOccupied 'notPortals', and the backend note "build/qa-fixtures/drive/QA drive j folder in use on the drive has files Portal did not put there".
2. Read the row unticked (QA-391-after-row-unticked.png), then ticked (QA-391-after-row-ticked.png).

Saw:
- Unticked: "Cannot copy: Q:\build\...\QA drive j folder in use already exists on the drive and Portal did not create it. Move or rename it first." once, then "Not on drive". The second line with the "/" spelling is gone. Good.
- Ticked: the row still adds "Copy / update selected skips this project: its folder on the drive already exists and Portal did not create it. Move or rename it first". So the reason and "Move or rename it first" appear twice again once the row is ticked, which the issue's Expected ("the reason once ... the way out once") excludes. The issue lists this line (its line 3) as part of the problem. The commit only removed the note (line 2).

Repro: 1. Run scratchpad qbulk.mjs steps above, or on a real drive: a project whose mirror folder exists with foreign files, tick its checkbox. 2. Read the row: two lines carrying the same explanation and advice.
Likely cause: skipReason() in src/lib/domains/projects/utils/driveSyncText.ts still returns the full "already exists ... Move or rename it first" text for notPortals, duplicating blockedLine(). Either shorten it (e.g. "skipped: folder on the drive in use") or hide it when the destination line already says why.

Not covered: the real backend note and flag (drive_sync.rs) against a real or folder drive; the button tooltip text.

## Fix (second pass)

`skipReason()` in `src/lib/domains/projects/utils/driveSyncText.ts` gave the full "already exists ... Move or rename it first" text (and the holdsChanges advice) for a blocked row, so a ticked row said it twice: once in the destination line (`blockedLine()`), once in the "Copy / update selected skips this project" line. For a blocked row it now says only "its folder on the drive is blocked, see above"; the reason and the way out stay in the destination line, once. `driveSyncText.test.ts` replaces the two old skip-text tests with one that checks both kinds (`notPortals`, `holdsChanges`) carry the advice exactly once across the two lines. 32 tests pass, `pnpm check` 0 errors 0 warnings, eslint and prettier clean. Not seen in the app: the Drive tab only runs in the Tauri window; a tester should tick a blocked row on a real or folder drive there.

Second pass 2026-12-19, real Tauri window over CDP with the `drive_sync_*` IPC calls stubbed (fake drive Q:, canned statuses; the real DriveSync.svelte ran, the backend did not). A blocked row gives the reason and "Move or rename it first" once; ticked, it adds only "its folder on the drive is blocked, see above". Not covered: the real backend's blocked-folder note and flag, a real drive; notes: `qa-batch-12-notes\D.md`.
