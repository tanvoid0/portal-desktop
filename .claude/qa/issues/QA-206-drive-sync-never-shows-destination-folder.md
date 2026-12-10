---
id: QA-206
title: Drive sync never says which folder on the drive a project is copied to
status: verified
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11, folder-drive harness). Verdict: **fixed**.

Ran: the External drive tab with twelve "QA drive ..." fixture projects over a plain-folder "drive" shown as `Q:\`
(`QA-drive-multi.mjs setup`, `QA-drive-multi-verify.mjs rows|dialog|actions|bulk`, `QA-drive-multi-dump.mjs`), every `drive_sync_*`
call answered by the harness exe built at HEAD (the real portal-core code). Rows at 1280x800 light, dark and 1024x600.

Seen, per row state:
- never copied: `Will be copied to Q:\build\qa-fixtures\drive\QA drive a never copied` (the original gap: the backend returned no folder here); button tooltip names the same folder.
- up to date, PC newer, drive newer, diverged, unfinished (file edited on the drive, drive-only tag, unfinished by this PC), uncommitted only: `Drive copy: Q:\...\<project>` on every one.
- folder already used by something Portal did not create: `Cannot copy: <folder> already exists ... Move or rename it first.`, Copy to drive disabled, tooltip says the same.
- "Overwrite drive" confirm: `Replace the drive copy of "QA drive e diverged" at Q:\build\qa-fixtures\drive\QA drive e diverged with the one on this PC? ...`; Cancel sends nothing.
- "Delete drive-only git data" confirm (drive holds a note, a ref and a remote): `Updating the drive copy at Q:\...\QA drive c pc newer deletes this git data ...`, also when it interrupts a bulk run.
- result lines: `Copied 27 files (26.3 KB) to Q:\...\QA drive a never copied`; `Copied 2 files (24 Bytes) from Q:\...\QA drive d drive newer to this PC`; `Copied 31 files (27 KB) to ...` after Overwrite; same after the confirmed git-data update.
- the intro line now states the rule ("A project usually goes to the same path as on this PC, without its drive letter; each row shows the exact folder.").
- no horizontal overflow at 1024; paths wrap (`wrap-anywhere`); dark theme legible.

Evidence: `.claude/qa/shots/QA-206-after-row-destinations-1280.png`, `-1280-dark.png`, `-1024.png`, `QA-206-after-folder-in-use-and-missing-1280.png`,
`QA-206-after-overwrite-confirm-names-folder-1280.png`, `QA-206-after-drive-only-git-data-confirm-names-folder-1280.png`,
`QA-206-after-bulk-confirm-names-folder-1280.png`, `QA-206-after-copied-line-names-folder-1280.png`, `QA-206-after-copied-from-drive-line-1280.png`.
Tooltips are native `title` attributes (not drawn in screenshots): read from the DOM.

Not covered: a real mounted volume and the `volume()` lookup, the apply/project locks (harness does not exercise them), the
`holdsChanges` and `unchecked` folder states and the "Included in ..." (covered) row (would need a nested project; creating one
was not possible once the instance's database pool stopped answering, see below). The first dump pass ran with the real project
list (212 projects); after the instance's DB pool was exhausted (`Failed to acquire connection from pool`, all DB commands, from
04:43 UTC and not recovering) the later runs answered `get_all_projects` in the page with the 12 fixtures. The drive-sync code under test does not use the database.
New, found while here: QA-391 (a blocked row says the same thing three times).
