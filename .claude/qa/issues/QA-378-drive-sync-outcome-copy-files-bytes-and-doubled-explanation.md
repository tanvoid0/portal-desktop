---
id: QA-378
title: 'Drive sync outcome copy: ''Copied 1 files'', ''Bytes'', and the same explanation twice when a repository cannot be set up'
status: verified
severity: polish
kind: copy
area: projects/drive-sync
mode: tauri
found: 2026-12-09
---

## Steps

QA-351 case D (this PC has a `.git` folder that is not a repository where the drive has a repository), press "Update this PC". Or any update that copies one file.

## Actual

The row prints "Copied 1 files (10 Bytes)" (plural for one, unit capitalised "Bytes"; the same card says "1 file behind" correctly one line above), and the "cannot be set up here (a .git is already there on this PC, but it is not a usable repository). Set it up ... by hand, or move it off the drive copy" sentence
appears twice in a row, once in the status note and once in red as "tool: this repository exists only on the drive and cannot be set up here ...", with "Copied 1 files (10 Bytes)" also in red between them (all outcome lines share the problem colour).

## Expected

"Copied 1 file (10 B)" (use the shared `formatFileSize` unit and a plural helper), the explanation once, the "Copied" line in the normal colour.

## Evidence

`.claude/qa/shots/QA-351-after-repo-cannot-be-set-up-refusal.png`.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

2026-12-10 note (not a verification; status stays open), mode tauri (dev instance 2, CDP :9223, HEAD d9233e11, folder-drive harness): seen while verifying QA-206.
- "Copied 1 files" is gone: an update of exactly one file now reads `Copied 1 file (24 Bytes) from Q:\build\qa-fixtures\drive\QA drive b up to date to this PC` (commit 069a450c builds the line in `copiedLine()` with a plural helper). Other counts read `Copied 2 files`, `Copied 27 files (26.3 KB)`.
- Still open: the capitalised unit (`24 Bytes`, from `formatFileSize`). Not rerun here: the "Copied" line's colour when there are problems and the doubled explanation (the QA-351 case D fixture was not built).

### Batch 8 re-check (2026-12-18)

Verified.

Date 2026-12-18, mode dev:web (headless Edge, http://localhost:1420, dev daemon 18421).

Not covered: the real drive path. drive_sync_* commands are desktop-only and need a mounted volume, so the page was run with the Tauri transport faked (window.isTauri + a stub __TAURI_INTERNALS__.invoke that answers drive_sync_drives/status/apply from the page and forwards everything else to the dev daemon). The QA-351 case D fixture (a .git that is not a repository) was not built; its status/notes text was reproduced as stub data. This tests the UI text and colour the Fix changed (DriveSync.svelte, driveSyncText.ts), not the Rust that produces the notes. Nothing touched a drive.

Steps
1. Fixtures "QA run details" and "QA run details long path" registered on the dev instance; /projects/sync > External drive at 1024x600 with the fake drive Q:\.
2. Row A: state "PC is 1 file behind", Update this PC returns filesCopied 1, bytesCopied 10, no notes.
3. Row B: status note "tool: this repository exists only on the drive and cannot be set up here (a .git is already there on this PC, but it is not a usable repository). Set it up by hand, or move it off the drive copy"; apply returns the same text in notes[], filesCopied 1, bytesCopied 10.
4. Row B again with failures ["f.txt: file is locked"] and an extra note "a different note".

Saw
- Row A result line: "Copied 1 file (10 B) from Q:\QA\fake to this PC" (singular, "B" not "Bytes").
- Row B: the explanation appears once (in the status line "PC is 1 file behind · tool: this repository ... drive copy"); the repeated red "tool: ..." line is gone. The Copied line is muted grey rgb(115,115,115).
- Row B with problems: Copied line grey; only "f.txt: file is locked" and "a different note" are red rgb(175,29,29) (new text is still shown, only the repeat is dropped).
- Shot: QA-378-after-outcome-with-problems.png (and QA-378-after-outcome-rows.png).
