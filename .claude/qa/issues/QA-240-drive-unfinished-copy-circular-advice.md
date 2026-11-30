---
id: QA-240
title: After an unfinished copy, merge and update each say to do the other first; only "Overwrite drive" works
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
