---
id: QA-240
title: After an unfinished copy, merge and update each say to do the other first; only "Overwrite drive" works
status: fixed
severity: major
kind: bug
area: projects/drive-sync
mode: backend (drive_sync functions run directly, not through the UI)
found: 2026-11-30
---

## Use case

Recover after a copy to the drive was interrupted.

## Steps

1. Another PC's copy does not finish (simulated by editing the manifest).
2. Press the offered "Merge into this PC", then try updating the drive.

## Expected

At least one non-destructive action works.

## Actual

Status is `Diverged`. Merge fails with "Update the drive first." Updating without force fails
with "Update this PC first, or overwrite the drive." Only "Overwrite drive" is left, although
the files in the repro were identical.

## Evidence

Developer pass, reproduced with the real functions; not re-checked by the lead.
`drive_sync.rs:1564-1575`, `:2308-2310`; `DriveSync.svelte:433-446`.

## Repro

`.claude/qa/scripts/QA-240.rs` (see QA-238 for how it was run).

## Fix

Root cause, two refusals that each assumed the other would work:

1. `status()` read an unfinished copy as `DriveBehind` only when this PC had started it
   (`mine`). Another PC's unfinished copy was always `Diverged`, even with identical files and
   zero differences (the repro printed `Diverged` with empty counts), so Update drive was
   refused ("Update this PC first, or overwrite the drive").
2. `to_local` refused any unfinished copy outright ("Update the drive first"), also when the
   drive held changes this PC lacked. Own or foreign, unfinished plus a drive change meant
   Merge -> "update the drive first", Update -> "update this PC first": only Overwrite left.

Fix, `src-tauri/portal-core/src/domains/projects/drive_sync.rs`:

- `status()`: any unfinished copy is `DriveBehind` unless the drive holds something this PC
  lacks (then `Diverged`). The note names the PC that started it ("... (started on OTHER-PC)").
  Drive-side deletions do not count as something to pull while the copy is unfinished.
- `to_local()`: no longer refuses an unfinished copy. It merges what the copy adds (files and
  commits in repos both sides have) and adds the note "Update the drive to finish it". With
  nothing to merge it refuses, naming the working step ("Update the drive to finish it"); with
  an unreadable replica it says "Overwrite the drive to replace it"; with a repo that only the
  drive has it says to finish the copy on the PC that started it, or overwrite.
- Two things are deliberately not taken from an unfinished copy (`Cmp::trusted`), both found in
  review: files it lacks (an interrupted case rename or file-to-folder swap removes the old file
  before the new one arrives, which would otherwise recycle this PC's copy) and a repo that only
  the drive has (half copied, `adopt_repo` could leave an empty `.git`). They are skipped with a
  note, and the drive-only repo keeps the row `Diverged` so Update drive does not delete it.

UI: no `DriveSync.svelte` change needed. The offered buttons now work: `DriveBehind` offers
Update drive, `Diverged` offers Merge, and both succeed in the cases above.

Regression tests (`drive_sync/tests.rs`; the first three and the added assertion failed on the
original code with the issue's messages, the last two cover the two review findings above):
`another_pcs_unfinished_copy_of_identical_files_is_finished_by_updating` (the repro),
`another_pcs_unfinished_copy_with_drive_changes_merges_then_updates`,
`own_unfinished_copy_with_a_drive_edit_merges_then_updates`,
`an_unfinished_copy_does_not_delete_here`, `an_unfinished_copy_is_not_adopted_as_a_repository`,
plus an assertion in `unfinished_copy_sees_drive_edits_and_refuses_what_it_cannot_compare`.

Checks (CARGO_TARGET_DIR and CARGO_BUILD_BUILD_DIR = D:/build/cargo/portal-desktop-qa317):
`cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml drive_sync` -> 59 passed, 0
failed (on the original code 4 failed: the first three tests and the added assertion);
`cargo check --lib` clean; `pnpm check` 0 errors; `pnpm lint` 0 errors (warnings pre-existing).
`src-tauri` was not rebuilt: the signatures of `to_drive`, `to_local` and `status` are unchanged.
No MCP impact (`portal.js` has no drive_sync call).

QA-239 (needs-decision, no code yet): not changed. This does widen one thing: an unfinished copy
by another PC used to be `Diverged`, which blocked a non-force Update drive; it is now
`DriveBehind` when the drive has nothing this PC lacks, so Update drive drops drive-only tags,
notes, custom refs and remotes the same way an ordinary `DriveBehind` already does. If QA-239 is
resolved by refusing or warning in `to_drive`, that guard covers this path too.

Needs the tester's live run (a real drive or a folder as the "drive"): copy a project with PC
A, break the copy (edit `.portal-sync/portal-sync.json`: `inProgress: true`, `writer:
"OTHER|x"`), then on this PC: row should read "Drive is behind · The last copy to the drive did
not finish (started on OTHER)" and Update drive should work. Then also edit a file inside the
drive copy: row reads Diverged, Merge into this PC should bring the file, then Update drive.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
