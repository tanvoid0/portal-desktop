---
id: QA-222
title: "External drive rows say \"1 uncommitted\" without saying what or where, and \"Merge into this PC\" explains nothing"
status: fixed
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

Root cause: the counts were bare numbers without a side, and the buttons had no description.

Change (commit 069a450c): counts read `1 uncommitted file on this PC` / `3 uncommitted files on the drive`. Every row button has a `title` saying what changes and what is left alone (from `to_drive` / `to_local`). The lead phrases "Drive is N commits ... behind" / "PC is ... behind" are unchanged (`QA-240.mjs` matches on them).
Files: `DriveSync.svelte`, `utils/driveSyncText.ts` (+ test).
Gates before commit 069a450c: prettier, eslint, check-shadcn-ui, `pnpm check` 0 errors / 0 warnings, vitest on the projects domain 86 passed, `drive_sync::` suite 70 passed, rustfmt clean, clippy `-D warnings` and the module tests in the gate worktree; independent reviews, their defects fixed. Live so far: only a fake `__TAURI_INTERNALS__` in Playwright (row destinations, tooltips, Overwrite confirm text, the line after a copy, the explanation line); a real drive is unverified.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
