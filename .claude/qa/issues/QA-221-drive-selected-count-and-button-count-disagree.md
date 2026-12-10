---
id: QA-221
title: "External drive: \"2 selected\" next to a greyed \"Copy / update selected (0)\", with no reason given"
status: fixing
severity: minor
kind: ux
area: projects/sync (External drive)
mode: tauri
found: 2026-11-30
---

## Use case

Select all projects and copy them in one go.

## Steps

1. External drive, pick a drive. One project "PC is behind", one "In sync". Tick Select all.

## Expected

"0 of 2 can be copied: 1 already in sync, 1 needs Update this PC", and per-row reasons.

## Actual

"2 selected", button greyed at "(0)". With another mix it read "2 selected" and "(1)". Which rows are skipped and why is not said. The line beside it reads "1 need attention".

Viewed with the drive commands answered inside the page (every write refused, none attempted); no drive was read or written for these states.

Principle: a disabled control explains itself.

## Evidence

`.claude/qa/shots/QA-221-before-two-selected-button-zero.png`, `.claude/qa/shots/QA-221-before-two-selected-button-one.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
