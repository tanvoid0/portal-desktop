---
id: QA-240
title: After an unfinished copy, merge and update each say to do the other first; only "Overwrite drive" works
status: verified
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

1. `status()` read an unfinished copy as `DriveBehind` only when this PC had started it.
   Another PC's was always `Diverged`, even with identical files, so Update drive was refused
   ("Update this PC first, or overwrite the drive").
2. `to_local` refused any unfinished copy outright ("Update the drive first"), also when the
   drive held changes this PC lacked. Only Overwrite was left.

Fix, `src-tauri/portal-core/src/domains/projects/drive_sync.rs`. An unfinished copy is
`DriveBehind` unless the drive holds something this PC lacks, and Merge works on what the copy
adds. "Another PC" is decided by the host name in `writer`, so a copy started from a folder
since moved on this PC still counts as this PC's.

What each case says:

- Nothing to bring: Merge refuses with "... the drive has nothing this PC lacks. Update the
  drive to finish it."
- This PC started it: Merge also adopts a repository that only the drive has. If the copy cannot
  be compared: "... cannot be checked (...). Overwrite the drive to replace it."
- Another PC started it, and the drive has a repository this PC lacks that holds new commits or
  differing files (also one with no commit yet), or, in a repository both have, a branch name this
  PC lacks while the drive has no new commits there, a ref outside `refs/heads`, `refs/stash` and
  `refs/remotes`, or a remote URL: the row is `Diverged`, and the status note and both refusals say
  "... (started on X), and the drive holds ... this PC does not have. Finish the copy on X
  ("Update drive" there), or overwrite the drive." A repository only the drive has is not adopted
  from it. With new commits Merge runs first; a branch name at a commit this PC already has is not
  created by it, and holds the row afterwards.
- Another PC started it and it cannot be compared (the real interruption: refs are copied before
  objects, so the drive's branch names a commit it does not hold): note, Merge and Update say
  "... Finish the copy on X first ("Update drive" there). Overwrite the drive only if that PC
  cannot." On X the same copy reads `DriveBehind` and Update drive repairs it (tested).

Known limits, not changed:

- While a copy is unfinished EVERY file missing from the drive is ignored, not only the ones the
  interrupted copy removed. A deletion synced earlier by a third PC is not carried here, and the
  next update puts the file back. An interrupted rename can be undone or leave both names.
- The tag/note/remote guard protects the drive from this PC only. If those were made on the
  drive itself, "Update drive" on X still removes them, as it does for any copy (QA-239). The
  same applies once the copy is finished. A PC whose remote URL differs from the drive's is also
  held back.
- The base records commit ids, not branch names, so a branch deleted or renamed on this PC since
  the last sync is also held during another PC's unfinished copy. Conservative, and accepted.
- Merge creates a drive branch only when it brings new commits (`pull_repo`). Outside another PC's
  unfinished copy nothing holds a drive-only branch at a known commit, and Update drive removes it.
- Possible follow-up to prevent the dangling-ref state: hold refs and `packed-refs` in memory
  before listing objects and write them after. Not done: objects are listed after the refs are
  copied on purpose, so commits made mid-copy arrive whole.

UI: no `DriveSync.svelte` change.

Tests (`drive_sync/tests.rs`):
`another_pcs_unfinished_copy_of_identical_files_is_finished_by_updating`,
`another_pcs_unfinished_copy_with_drive_changes_merges_then_updates`,
`own_unfinished_copy_with_a_drive_edit_merges_then_updates`,
`own_unfinished_copy_with_a_drive_only_repository_adopts_it`,
`an_unfinished_copy_does_not_delete_here`,
`an_unfinished_copy_is_not_adopted_as_a_repository`,
`another_pcs_unfinished_copy_with_drive_only_refs_is_not_updated_over`,
`another_pcs_unfinished_drive_only_repository_without_new_commits_is_finished_there`,
`another_pcs_unfinished_copy_with_a_drive_only_branch_is_not_updated_over`,
`a_ref_without_its_objects_is_finished_on_the_pc_that_has_them`,
`a_failed_adoption_leaves_no_repository_behind` (QA-350),
`unfinished_copy_sees_drive_edits_and_refuses_what_it_cannot_compare`.

Checks (CARGO_TARGET_DIR and CARGO_BUILD_BUILD_DIR = D:/build/cargo/portal-desktop-qa317, from
`src-tauri/portal-core`): `cargo test --lib drive_sync` -> 65 passed, 0 failed (63 after the first
review round, before which its new and extended tests gave 58 passed, 5 failed); `cargo check --lib` clean for
`drive_sync` (39 warnings elsewhere). Clippy not run. No frontend change after the first commit.
`src-tauri` not rebuilt: `to_drive`, `to_local` and `status` keep their signatures.
No MCP impact (`portal.js` has no drive_sync call).

Needs the tester's live run (a real drive, or a folder as the "drive"). Copy a git project from
this PC; before each step restore a finished copy, then edit `.portal-sync/portal-sync.json` to
`inProgress: true`, `writer: "OTHER|x"`:

1. Row reads "Drive is behind · The last copy to the drive did not finish (started on OTHER)";
   Update drive works.
2. Also edit a file inside the drive copy: Diverged; Merge into this PC brings it; then Update
   drive works.
3. Also `git tag keep` in the drive copy: Diverged with the "tags, notes, other refs or remotes"
   note; Merge refuses naming OTHER; the tag is still there.
4. Dangling ref: write `1111111111111111111111111111111111111111` (plain ASCII) into
   `.git/refs/heads/<branch>` of the drive copy: "Cannot check the drive copy · ... Finish the
   copy on OTHER first ...", only Overwrite offered, this PC unchanged.
5. Same shape on the PC that started it: commit here, write that commit's id into the drive's
   branch file, set `inProgress: true` and leave `writer` as it is: "Drive is ... behind", and
   Update drive repairs it.

QA-239 (needs-decision): no general guard added.

## Verification

2026-12-07, mode tauri UI over a plain-folder drive, main 33d91858 + working tree. **Result:
verified.** The app's command only accepts a mounted non-system volume, so the External drive tab's
`drive_sync_*` calls were answered by a harness running this tree's `portal-core` `drive_sync`
functions (`drive-sync-folder.mjs`). No real volume was read or written.

`QA-240.mjs`, all passed:

1. Another PC, identical files: "Drive is behind ... (started on OTHER)", Update drive, In sync.
2. Drive file edited: Diverged, Merge into this PC brought it, then Update drive, In sync.
3. `git tag keep` on the drive: Diverged with the refs note; Merge refused naming OTHER; tag kept.
4. Dangling ref: "Cannot check the drive copy ... Finish the copy on OTHER first", only Overwrite
   drive, this PC unchanged.
5. Same on the PC that started it: "Drive is 1 file behind", Update drive repaired it.
6. Extra, drive-only branch: held as Diverged, branch kept.

Seen on the way: the Diverged line claims "PC has changes the drive lacks" when the PC has none,
filed as QA-372. Not tested: the command layer (volume lookup, apply and project locks), two real
PCs, a real interrupted copy. Shots: `.claude/qa/shots/QA-240-after-*.png`.
