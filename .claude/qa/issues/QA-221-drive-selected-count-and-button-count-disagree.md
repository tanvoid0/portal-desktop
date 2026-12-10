---
id: QA-221
title: "External drive: \"2 selected\" next to a greyed \"Copy / update selected (0)\", with no reason given"
status: fixed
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

Root cause: "N selected" counts every ticked project, while the button counts only `notOnDrive` + `driveBehind`, and nothing said what happened to the rest.

Change (commit 069a450c): one classification (`summarizeSelection`, `skipReason`, `isCopyable` in `utils/driveSyncText.ts`) drives the button count, a visible line such as `0 of 2 can be copied: 1 already in sync, 1 needs Update this PC` (the header button has `aria-describedby` on it), a per-row skip line, and the bulk-run toast `Not copied: ...`. Other folder states (`folder_occupied`) are described under QA-206.
Files: `DriveSync.svelte`, `utils/driveSyncText.ts` (+ test).
Gates before commit 069a450c: prettier, eslint, check-shadcn-ui, `pnpm check` 0 errors / 0 warnings, vitest on the projects domain 86 passed, `drive_sync::` suite 70 passed, rustfmt clean, clippy `-D warnings` and the module tests in the gate worktree; independent reviews, their defects fixed. Live so far: only a fake `__TAURI_INTERNALS__` in Playwright (row destinations, tooltips, Overwrite confirm text, the line after a copy, the explanation line); a real drive is unverified.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
