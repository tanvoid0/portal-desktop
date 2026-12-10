---
id: QA-372
title: "Drive sync: a Diverged row says \"PC has changes the drive lacks\" when this PC has none"
status: verified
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

Root cause: `describe()` fell back to `PC has changes the drive lacks` when both PC counts were zero (an unfinished copy, or a drive-only tag, branch or repository makes the state Diverged).

Change (commit 069a450c): the PC clause is written only when this PC has counts; otherwise the line reads `Diverged: drive has 1 file the PC lacks` / `Diverged: drive has changes the PC lacks`. The word "Diverged" is kept (`QA-240.mjs` cases 2, 3, 6).
Files: `utils/driveSyncText.ts` (+ test).
Gates before commit 069a450c: prettier, eslint, check-shadcn-ui, `pnpm check` 0 errors / 0 warnings, vitest on the projects domain 86 passed, `drive_sync::` suite 70 passed, rustfmt clean, clippy `-D warnings` and the module tests in the gate worktree; independent reviews, their defects fixed. Live so far: only a fake `__TAURI_INTERNALS__` in Playwright (row destinations, tooltips, Overwrite confirm text, the line after a copy, the explanation line); a real drive is unverified.

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11, folder-drive harness). Verdict: **fixed**.

Ran `QA-drive-multi-verify.mjs rows` (and `QA-drive-multi-dump.mjs`) against the original steps: a finished copy marked unfinished by another PC (`OTHER|x`), this PC untouched.
- one file edited in the drive copy only: `Diverged: drive has 1 file the PC lacks · 1 uncommitted file on the drive · The last copy to the drive did not finish (started on OTHER)`. No "PC has".
- only a tag on the drive: `Diverged: drive has changes the PC lacks · The last copy to the drive did not finish (started on OTHER), and the drive holds tags, notes, other refs or remotes this PC does not have. Finish the copy on OTHER ("Update drive" there), or overwrite the drive.` No "PC has".
- a really diverged row (commits and files on both sides) still names both sides: `Diverged: PC has 1 commit and 2 files the drive lacks, drive has 1 commit and 2 files the PC lacks`.
- the word "Diverged" is kept (QA-240 matches on it); both unfinished rows still offer Merge into this PC and Overwrite drive.

Evidence: `.claude/qa/shots/QA-372-after-diverged-drive-only-1280.png` (same rows as the before shot), `-1280-dark.png`, `-1024.png`.

Not covered: a drive-only branch on its own (QA-240 case 6 prints it; same code path as the tag case, not rerun here). Same DB-pool caveat as QA-206 for the shot runs.
