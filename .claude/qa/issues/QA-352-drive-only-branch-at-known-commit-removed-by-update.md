---
id: QA-352
title: '"Update drive" removes a branch made on the drive copy when it points at a commit this PC already has'
status: fixed
severity: minor
kind: bug
area: projects/drive-sync
mode: backend (found by reading drive_sync.rs, not reproduced on a finished copy)
found: 2026-12-07
---

## Use case

Name a branch on the drive copy, then update the drive from this PC.

## Steps

1. Copy a repo to the drive.
2. On the drive copy run `git branch x`.
3. Change something on the PC and "Update drive" (no force).

## Expected

The branch is kept, or the update refuses and says why.

## Actual

Inferred: status counts commits, not branch names, so the update runs and the branch is removed.
Merge does not create it either (`pull_repo` skips a branch at a commit this PC has). QA-240
guards this only for another PC's unfinished copy. Same family as QA-239 (tags, notes, remotes);
probably decide them together.

## Evidence

`tips` / `pull_repo` in `src-tauri/portal-core/src/domains/projects/drive_sync.rs`.

## Repro

`cargo test` on scratch folders (steps above).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
