---
id: QA-351
title: A repository that exists only on the drive and has no new commits is merged as plain files, so a later update may remove its .git
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
