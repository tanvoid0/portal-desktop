---
id: QA-374
title: 'Drive sync: a repository with no commits arrives without its staged state, and the next "Update drive" replaces the drive''s index and drops the staged blob'
status: verified
severity: minor
kind: bug
area: projects/drive-sync
mode: backend (found while fixing QA-351; reproduced on temp directories only, never against a real drive)
found: 2026-12-09
---

## Use case

A repository with no commits yet, with files staged (`git add`), lives only on the drive. "Update this PC"
brings it over (QA-351 now makes it arrive as a repository), then "Update drive" is run.

## Steps

1. On the drive copy: `git init tool`, write `t.txt`, `git add t.txt` (staged `A  t.txt`).
2. This PC: Drive sync > Update this PC. The repository arrives with its `.git`.
3. Drive sync > Update drive.

## Expected

The staged state survives both ways: `git status` on this PC shows `A  t.txt`, and after "Update drive" the
drive's repository still has `t.txt` staged with the version that was staged.

## Actual

`create_repo` makes no index when there is no HEAD, so the files arrive untracked (`?? t.txt`). The following
"Update drive" replaces the drive's index with this PC's, so the drive shows `?? t.txt` too, and the staged
blob is removed from the drive when it differs from the file on disk (`git cat-file -e <blob>` fails
afterwards). File contents are never lost; the staged-ness and a superseded staged version are.

## Evidence

See the `## Fix` section of QA-351, which reproduced it and recorded the gap. The test
`a_drive_only_repository_without_commits_arrives_as_a_repository` in
`src-tauri/portal-core/src/domains/projects/drive_sync/tests.rs` notes it.

## Not checked

Whether a repository WITH commits loses staged-only content the same way on "Update drive".

## Why it was not fixed with QA-351

Carrying the index needs the staged blobs fetched from the drive (they are unreachable from any ref, so a
plain fetch does not bring them) and `git update-index --index-info`. That is not small or safe to do blind
inside `create_repo`, and QA-351's data-loss part (the drive's whole `.git` removed) is fixed without it.

## Fix

Decided 2026-12-19: fix. New `carry_index` in `drive_sync.rs`, called from `create_repo`: packs the staged blobs from the drive by id (they are on no ref) and unpacks them locally, then loads the drive's `ls-files -s -z` into the index. This PC then holds the same index and blobs, so "Update drive" no longer drops the staged blob. On failure the files still arrive and a conflict note says the staged state was not brought; a failed load resets the index to HEAD (review finding: it had been left empty, which reads as every file staged for deletion); a non-UTF-8 staged path leaves the index alone. Repos WITH commits and staged-only content were checked too (new test `staged_only_content_of_a_drive_only_repository_survives_both_ways`). Checks: `cargo test --lib -- drive_sync` passed, clippy -D warnings.

Not verified: a real drive (exFAT/FAT); a repo on both sides with staged-only content on the drive and a different index here still has the drive index replaced by this PC's (no test).

## Verification

2026-12-19, harness exe (`D:\build\qa-harness`) running the working tree's drive_sync code with a plain folder as the drive; NOT the window (it lists only D:\ as a drive, a real volume, so it was not used). Repo with no commits and staged t.txt: after "Update this PC" `A  t.txt`; after changing t.txt and "Update drive" the staged blob is still on the drive and t.txt still staged. A repo with commits and staged-only content survives both ways. Not covered: a real or exFAT/FAT drive, the window UI; notes: `qa-batch-12-notes\D.md`.
