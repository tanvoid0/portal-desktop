---
id: QA-222
title: "External drive rows say \"1 uncommitted\" without saying what or where, and \"Merge into this PC\" explains nothing"
status: verified
severity: polish
kind: copy
area: projects/sync (External drive)
mode: tauri
found: 2026-11-30
---

## Use case

Work out what each row button will do before pressing it.

## Steps

1. External drive with a "drive behind" project and a "diverged" project.

## Expected

"1 uncommitted file on this PC". One line or tooltip per button saying what changes and what is left alone.

## Actual

"Drive is 3 commits and 2 files behind - 1 uncommitted" (on which side? files or commits?), while other rows say "uncommitted on drive". "Merge into this PC" and "Update this PC" carry no description or tooltip: will uncommitted drive files come across, can it conflict, does the drive change? I did not press them, so whether a confirmation then explains it is unverified.

Viewed with the drive commands answered inside the page (every write refused, none attempted); no drive was read or written for these states.

Principle: say the consequence before the click.

## Evidence

`.claude/qa/shots/QA-222-before-merge-and-uncommitted-wording.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the counts were bare numbers without a side, and the buttons had no description.

Change (commit 069a450c): counts read `1 uncommitted file on this PC` / `3 uncommitted files on the drive`. Every row button has a `title` saying what changes and what is left alone (from `to_drive` / `to_local`). The lead phrases "Drive is N commits ... behind" / "PC is ... behind" are unchanged (`QA-240.mjs` matches on them).
Files: `DriveSync.svelte`, `utils/driveSyncText.ts` (+ test).
Gates before commit 069a450c: prettier, eslint, check-shadcn-ui, `pnpm check` 0 errors / 0 warnings, vitest on the projects domain 86 passed, `drive_sync::` suite 70 passed, rustfmt clean, clippy `-D warnings` and the module tests in the gate worktree; independent reviews, their defects fixed. Live so far: only a fake `__TAURI_INTERNALS__` in Playwright (row destinations, tooltips, Overwrite confirm text, the line after a copy, the explanation line); a real drive is unverified.

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11, folder-drive harness). Verdict: **fixed**.

Ran `QA-drive-multi-verify.mjs rows` and `QA-drive-multi-dump.mjs` (twelve fixture rows, folder drive), 1280x800 light/dark, 1024x600.

Row text now (the bare "1 uncommitted" is gone, each count names its side):
- PC newer: `Drive is 1 commit and 2 files behind · 1 uncommitted file on this PC`
- drive newer: `PC is 1 commit and 2 files behind · 1 uncommitted file on the drive`
- diverged: `Diverged: PC has 1 commit and 2 files the drive lacks, drive has 1 commit and 2 files the PC lacks · 1 uncommitted file on this PC · 1 uncommitted file on the drive`
- uncommitted edit only: `Drive is 1 file behind · 1 uncommitted file on this PC`

Every row button has a `title` that says what changes and what is left alone (read from the DOM; native tooltips are not drawn in screenshots):
- Update this PC (378 chars): brings what the drive has and this PC lacks, "uncommitted ones too", a file changed on both sides is left alone and listed, deletions go to the Recycle Bin, "The drive copy is not changed."
- Merge into this PC (328): commits on both sides are merged on the checked-out branch, other diverged branches listed, a merge is skipped and listed if it would conflict, overwrite untracked files or find uncommitted tracked changes, "The drive copy is not changed."
- Update drive: copies what changed here to `Q:\...`, removes what you deleted here, "This PC is not changed."
- Copy to drive: names the folder, ".env and other ignored files in plain text", "This PC is not changed."
- Overwrite drive: "Replaces Q:\... with this PC's copy. Commits and edits that exist only on the drive are permanently deleted. This PC is not changed."

I did press Update this PC (drive newer fixture): it brought the committed file and the uncommitted one across, row then `In sync · 2 uncommitted files on this PC`
(the drive's uncommitted file is now an uncommitted file here), matching the tooltip. I did not press Merge into this PC (QA-240 covers it).

Evidence: `.claude/qa/shots/QA-222-after-uncommitted-wording-1280.png`, `-1280-dark.png`, `-1024.png`; button tooltips in the dump printed by `QA-drive-multi-dump.mjs`.

Not covered: Merge into this PC pressed on a conflicting file; the tooltips are `title` only, so a keyboard user gets them only as the accessible description, not as a visible tip (not filed: it is the pattern used elsewhere in the app).
