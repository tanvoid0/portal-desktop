---
id: QA-206
title: Drive sync never says which folder on the drive a project is copied to
status: fixed
severity: minor
kind: ux
area: projects/sync (External drive)
mode: tauri
found: 2026-11-30
---

## Use case

Before pressing "Copy to drive" (which writes `.env` files in plain text) or "Overwrite drive",
check where the files will go; afterwards, find the copy.

## Steps

1. Projects > Sync > External drive, pick a drive.

## Expected

Each row, or at least the confirm and the result, names the destination, e.g.
`D:\Users\…\my-app`.

## Actual

Rows show only the PC path and a state. Neither "Not on drive", the synced states, the
Overwrite confirm nor the "Copied N files" line names a folder. The mirror-the-same-path rule is
not stated anywhere on the page. `DriveProjectStatus.driveFolder` is returned and not rendered
(`DriveSync.svelte`).

## Evidence

`.claude/qa/shots/QA-206-before-no-destination-shown.png` (fake backend, every status carries a
driveFolder), `.claude/qa/shots/sweep-drive-sync-real-status.png` (real drive, read only),
`.claude/qa/shots/sweep-drive-sync-overwrite-confirm.png`

## Repro

`node .claude/qa/scripts/sweep-drive-sync-ui.mjs` (fake backend, nothing is written)

## Fix

Root cause: the page never rendered `driveFolder`, and the backend returned it null for a project not yet on the drive (the case that matters). The mirror rule (the same path minus the drive letter) was stated nowhere.

Change (commit 069a450c):
- `status()` in `drive_sync.rs` now sets `drive_folder` for `NotOnDrive`, also when the folder holds files Portal did not put there (one assignment).
- Rows read `Will be copied to Q:\projects\app` / `Drive copy: Q:\projects\app`. The Overwrite and "delete drive-only git data" confirms name the folder; the result line reads `Copied 7 files (11.8 MB) to Q:\projects\app` (or `from ... to this PC`); button tooltips name the folder; the intro states the rule.
- `folder_occupied` is now `Option<FolderOccupied>` (`notPortals` | `holdsChanges` | `unchecked`; the generated `FolderOccupied.ts` is hand-written to the ts-rs shape, so `pnpm gen:types` should be a no-op). `notPortals`: "Move or rename it first". `holdsChanges` (the folder sits inside another project's drive copy that has drive-only changes): "bring those changes to this PC first (Update this PC on that project)"; the backend error for that case says the same, because moving that folder would pull files out of the other project's copy. `unchecked` (the compare failed): the row stays readable and says it "could not be checked ... Refresh", Copy to drive is disabled, and a WARN is logged.
Files: `src/lib/domains/projects/components/DriveSync.svelte`, `utils/driveSyncText.ts` (+ test), `generated/DriveProjectStatus.ts`, `generated/FolderOccupied.ts`, `src-tauri/portal-core/src/domains/projects/drive_sync.rs`, `drive_sync/tests.rs` (`not_on_drive_names_the_folder_it_will_go_to`).
No MCP impact (no `#[rpc]` shape change; `portal.js` has no drive_sync).
Gates before commit 069a450c: prettier, eslint, check-shadcn-ui, `pnpm check` 0 errors / 0 warnings, vitest on the projects domain 86 passed, `drive_sync::` suite 70 passed, rustfmt clean, clippy `-D warnings` and the module tests in the gate worktree; independent reviews, their defects fixed. Live so far: only a fake `__TAURI_INTERNALS__` in Playwright (row destinations, tooltips, Overwrite confirm text, the line after a copy, the explanation line); a real drive is unverified.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
