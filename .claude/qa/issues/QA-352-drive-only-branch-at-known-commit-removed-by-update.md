---
id: QA-352
title: '"Update drive" removes a branch made on the drive copy when it points at a commit this PC already has'
status: verified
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

Verified.

Date 2026-12-18, mode dev:web, but NOT exercised in the running app: Update drive (drive_sync_*) is desktop-only and needs a mounted volume, so the dev:web browser cannot drive it. What was run instead is the Rust test that encodes this issue's exact steps against the working tree (HEAD 05a9ba5f, includes 3c28e506).

Not covered: the live "Update and delete" confirm dialog in the window with a real drive; the UI side of that dialog is the same one used for other drive-only git data (DriveSync.svelte apply(), pendingRemovals > confirmAction), which this fix reuses unchanged.

Steps
1. From src-tauri/portal-core: `cargo test --lib drive_sync` (CARGO_TARGET_DIR/BUILD_DIR pointed at D:/build/cargo/portal-core-qa because the default I: path is missing on this machine; nothing in the repo touched).
2. Included: a_drive_only_branch_at_a_known_commit_needs_confirmation: copy a repo, `git branch x` on the drive copy, change a file on the PC, Update drive without force.

Saw
- 73 passed, 0 failed (123 s).
- That test asserts: the first update returns pending_removals containing "branch x", copies nothing (b.txt absent on the drive, branch x still there); after confirmation the update proceeds and removes it. Expected per the issue: "the update refuses and says why" (asks first).
