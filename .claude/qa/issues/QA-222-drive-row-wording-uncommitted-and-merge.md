---
id: QA-222
title: "External drive rows say \"1 uncommitted\" without saying what or where, and \"Merge into this PC\" explains nothing"
status: fixing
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
