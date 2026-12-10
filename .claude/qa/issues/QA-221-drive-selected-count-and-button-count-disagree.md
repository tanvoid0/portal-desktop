---
id: QA-221
title: "External drive: \"2 selected\" next to a greyed \"Copy / update selected (0)\", with no reason given"
status: verified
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11, folder-drive harness). Verdict: **fixed**.

Ran `QA-drive-multi-verify.mjs select` and `bulk` (twelve fixture rows over a folder drive), 1280x800 light and dark, 1024x600.

- Original steps (one "PC is behind" project, one "In sync", both ticked): `2 selected`, then beside it `0 of 2 can be copied: 1 already in sync, 1 needs Update this PC`; header button `Copy / update selected (0)` disabled with `aria-describedby="drive-selection-summary"` pointing at that line; each ticked row carries its own reason (`Copy / update selected skips this project: already in sync` / `...the drive has changes this PC lacks, and copying would delete them. Use Update this PC`).
- Add a never-copied and a PC-newer project: `4 selected`, `2 of 4 can be copied: 1 already in sync, 1 needs Update this PC`, button `(2)` enabled, the two copyable rows carry no skip line.
- Select all (filter "QA drive"): `12 selected`, `5 of 12 can be copied: 1 already in sync, 1 with the drive folder already in use, 1 needs Update this PC, 2 need Merge into this PC or Overwrite drive, 1 needs finishing on the PC that started the copy, 1 with the folder missing on this PC`, button `(5)`. Selected, summary and button agree; a skip reason on every skipped row (diverged, unfinished-by-other-PC, folder in use, folder missing, drive newer, in sync).
- Untick all: summary line disappears, button `(0)` disabled, no stale `aria-describedby`.
- Bulk run with that mix (two copyable): ran only the two copyable projects (harness log: two `toDrive`, no confirmed deletion), then `Finished 2 of 2. 1 with problems (see the rows). Not copied: 1 already in sync, 1 with the drive folder already in use, 1 needs Update this PC, 1 needs Merge into this PC or Overwrite drive` in the page and the same in a warning toast; the toast fits the window once settled.
- The old "1 need attention" text is gone from this tab.

Evidence: `.claude/qa/shots/QA-221-after-two-selected-button-zero-1280-2.png` (same view as the before shot), `-1024-2.png`, `-1280-dark.png`;
`QA-221-after-four-selected-button-two-1280-2.png`; `QA-221-after-select-all-top-1280-2.png`, `QA-221-after-select-all-skip-reasons-1280-2.png`, `-1024-2.png`;
`QA-221-after-bulk-running-1280-3.png`, `QA-221-after-bulk-summary-says-not-copied-1280-2.png`. (Shots without `-2` for these names were taken
scrolled past the top bar before I fixed my script; they are kept.)

Not covered: a real drive; the apply/project locks; `unchecked` ("cannot be checked") and "Included in ..." (covered) rows; selecting
rows, then filtering them out of view (the count includes hidden selected rows; not exercised). The same DB-pool caveat as QA-206 applies (project list answered in the page for the shot runs).
New, found while here: QA-392 (after a bulk run the live selection line and the run summary stack with different numbers, and a just-copied row says it is skipped).
