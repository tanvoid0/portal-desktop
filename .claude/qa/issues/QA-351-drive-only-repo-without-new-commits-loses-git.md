---
id: QA-351
title: A repository that exists only on the drive and has no new commits is merged as plain files, so a later update may remove its .git
status: verified
severity: major
kind: bug
area: projects/drive-sync
mode: backend (found by reading drive_sync.rs, not reproduced)
found: 2026-12-07
---

## Use case

Bring down a folder that became a repository on the drive copy (`git init`, nothing committed yet).

## Steps

1. A finished drive copy; on it, a nested folder gets `git init` and uncommitted files.
2. "Update this PC".
3. Change something on the PC and "Update drive".

## Expected

The repository arrives as a repository, or the drive's `.git` is left alone.

## Actual

Inferred from the code, not reproduced: `to_local` adopts only repos with `drive_ahead > 0`, so
the files arrive without `.git`; the next update mirrors this PC's folder over the drive and may
remove the drive's `.git` (and with it anything staged there).

## Evidence

`to_local` and `compare` in `src-tauri/portal-core/src/domains/projects/drive_sync.rs`. Noticed
while closing the QA-240 review, which covers only another PC's unfinished copy.

## Repro

`cargo test` on scratch folders (steps above).

## Fix

Cause: a repo only the drive has is signalled solely by `drive_ahead` (commits it holds that this PC
lacks), which is 0 for one with no commits. `to_local` therefore did not adopt it (`bring`), its files
arrived as plain files, the status read in sync, and the next `to_drive` mirrored this PC's folder over the
drive and removed the drive's `.git` (`drive_only_git` guards only repos present on both sides).
Reproduced first (temp dirs only): `.git` did not arrive, and "Update drive" then returned Ok and removed
`tool/.git`.

Change (`drive_sync.rs`): `compare` marks a repo the drive has, this PC lacks and the base never saw as
`Repo::new_there`, commits or not. It counts as unpulled in `report` and `status` (so "Update drive" is
refused with "Update this PC first" until it arrives, also when its files are already here), as drive-only
in `only_there`, as something an unfinished own copy adds, and as a loss in the takeover check. `to_local`
now adopts any repo only the drive has (`bring` = `drive_ahead > 0 || only_there`, previously the second
part applied only to another PC's unfinished copy), and the base does not record a repo that is still
missing here, so a failed adoption stays visible instead of reading as "removed here".

Tests (`drive_sync/tests.rs`): `a_drive_only_repository_without_commits_arrives_as_a_repository` and
`a_drive_only_repository_is_not_removed_by_updating_the_drive`, both failed before. All 68 `drive_sync::`
tests pass. Gates: clippy `--all-targets -- -D warnings` clean in `src-tauri/portal-core` and `src-tauri`.
Review follow-up: when "Update this PC" cannot set a drive-only repo up (its `.git` on the drive is a
file, a `.git` that is not a repository is in the way here, or a link is), `new_there` stays set and
"Update drive" stays refused. The card note and that refusal now name the repository and the cause and
say to set it up on this PC by hand or move it off the drive copy, and that overwriting would delete it
(`bring_note`, `adopt_blocker`; the conflict from `to_local` names the cause too). What Overwrite deletes
is unchanged. Test: `a_drive_only_repository_that_cannot_be_set_up_says_which_and_why` (the cause here:
a `.git` folder that is not a repository).

KNOWN GAP, not fixed: a repo with no commits arrives without its index (`create_repo` makes none without a
HEAD), so files staged on the drive arrive untracked, and the following "Update drive" replaces the
drive's index with this PC's (checked: `A  t.txt` on the drive became `?? t.txt`) and removes the staged
blob from the drive when it differs from the file on disk (`git cat-file -e` of it fails afterwards). File
contents are never lost; only the staged-ness and a superseded staged version are. Carrying the index needs
the staged blobs fetched from the drive (unreachable from any ref, so not by a plain fetch) and
`update-index --index-info`, which is not small or safe to do blind in `create_repo`; the test notes it.
Not checked: whether a repo with commits loses staged-only content the same way.

Unverified live (never run against a real drive): the Drive sync card reads "PC is behind" with 0 counts for
such a repo (`DriveSync.svelte` `describe`), not a count of the repository.

## Verification

2026-12-09, mode tauri UI over a plain-folder drive (harness exe over f192de15 `drive_sync`, see the method note above), script `drive-live.mjs 351` and `351e`.
Fixture: a PC repo "QA drive pc" with one commit, copied to the folder drive; then a nested folder `tool/` got `git init` + an uncommitted `t.txt` ON THE DRIVE COPY (no commit).
- A. Card before: "PC is 1 file behind . 1 uncommitted on drive . The repository tool exists only on the drive. Update this PC to bring it; if that fails, set it up on this PC by hand."
  Buttons: "Update this PC", "Overwrite drive". No "Update drive" (refused until it arrives). After "Update this PC": "In sync . 1 uncommitted | Copied 1 files (10 Bytes) |
  tool: repository created from the drive". On this PC `tool/.git` exists, `git rev-parse --is-inside-work-tree` = true, `t.txt` arrived (untracked, `?? t.txt`).
- B. Changed `a.txt` on this PC (committed), card "Drive is 1 commit and 1 file behind", "Update drive": "In sync | Copied 46 files". The drive copy's `tool/.git` is still there and the root
  repo on the drive holds the new commit.
- C. Control, drive-only repo WITH a commit: arrives with its commit ("tool: repository created from the drive").
- D. Cannot be set up: this PC has `tool/.git` as an empty folder (not a repository), the drive has a real `tool` repo. Update this PC shows (in the card and in the outcome) "The repository tool exists
  only on the drive and cannot be set up here (a .git is already there on this PC, but it is not a usable repository). Set it up on this PC by hand, or move it off the drive copy; overwriting the
  drive would delete it." "Update drive" is not offered, and the drive copy's `tool/.git` survives.
- E. The "Unverified live" item: a drive-only EMPTY repo (`git init`, no files): card reads "PC is behind . The repository emptytool exists only on the drive. Update this PC to bring it; ..."
  (0 counts, but the sentence names the repository), "Update this PC" gives "In sync | Copied 0 files (0 Bytes) | emptytool: repository created from the drive", `emptytool/.git` arrives, and a later
  "Update drive" keeps the drive's `emptytool/.git`.
Result: holds, as the Fix describes. Not retested: the KNOWN GAP (staged files arrive untracked), a real drive, bulk copy.
Copy nits seen on the way: QA-378.
Screenshots: `QA-351-after-drive-only-repo-card-before-update.png`, `QA-351-after-drive-only-repo-arrived.png`, `QA-351-after-update-drive-keeps-git.png`,
`QA-351-after-repo-cannot-be-set-up-refusal.png`, `QA-351-after-empty-drive-only-repo-card.png`. (`QA-351-after-repo-cannot-be-set-up-card.png` was taken while the card still said
"Checking...", do not cite.)
Recorded on the board from the qa-tester's report of the same day (QA loop 3); the board could not be written from that session group when the test ran.
