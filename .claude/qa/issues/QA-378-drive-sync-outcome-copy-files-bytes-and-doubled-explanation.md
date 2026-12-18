---
id: QA-378
title: 'Drive sync outcome copy: ''Copied 1 files'', ''Bytes'', and the same explanation twice when a repository cannot be set up'
status: fixed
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
