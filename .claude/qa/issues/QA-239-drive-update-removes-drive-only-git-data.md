---
id: QA-239
title: "Update drive" removes git notes, custom refs and remotes made on the drive copy, with no warning
status: needs-decision
severity: major
kind: bug
area: projects/drive-sync
mode: backend (drive_sync functions run directly, not through the UI)
found: 2026-11-30
---

## Use case

Update the drive copy from this PC without losing work that exists only on the drive.

## Steps

1. Copy a repo to the drive.
2. On the drive copy add a `git notes` entry, a ref `refs/keep/wip` and a remote.
3. Change something on the PC and update the drive (no force).

## Expected

The drive-only data is kept, or the update refuses and says why.

## Actual

Status says `InSync`, then `DriveBehind`. The update returns no conflicts, failures or notes,
and all three are gone. A commit reachable only from such a ref would be lost too (inferred,
not reproduced).

## Evidence

Developer pass, reproduced with the real functions; not re-checked by the lead.
`drive_sync.rs:582-625` (only heads, HEAD and stash tracked), `:1837-1845`, `:1992-2002`.
The header comment at `:14` admits this only for tags.

Decision needed: carry drive-only refs back, or refuse the update.

## Repro

`.claude/qa/scripts/QA-239.rs` (see QA-238 for how it was run).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
