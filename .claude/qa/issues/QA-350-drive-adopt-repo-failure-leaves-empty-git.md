---
id: QA-350
title: A failed "Merge into this PC" of a repository that exists only on the drive can leave an empty .git behind
status: open
severity: minor
kind: bug
area: projects/drive-sync
mode: backend (found by reading drive_sync.rs, not reproduced)
found: 2026-12-06
---

## Use case

Bring a repository that was created on the drive (or by another PC) down to this PC.

## Steps

1. A repository exists only in the drive copy (a nested `tool/` folder with its own `.git`).
2. Its objects are not all readable on the drive (for example half copied, or a file the drive
   cannot read).
3. Press "Merge into this PC" / "Update this PC".

## Expected

The merge fails with a message and this PC is left as it was.

## Actual

`adopt_repo` (`drive_sync.rs`, `fn adopt_repo`) runs `git init` in the local folder first, then
`git fetch`. If the fetch fails, the `?` returns and nothing removes the `.git` it just
created. Inferred from the code, not reproduced: the next `status` finds a local repo with no
commits and a drive repo, `compare` errors, and the row stays `Error` ("Cannot check the drive
copy"), whose only offered action is "Overwrite drive", which would replace the drive repo with
the empty local one.

Seen while fixing QA-240, which now refuses to adopt a drive-only repo from an unfinished copy,
so that path is closed; a finished copy that fails to fetch still reaches it.

## Evidence

`adopt_repo` in `src-tauri/portal-core/src/domains/projects/drive_sync.rs`: `git(&["init", "-q"])?`
followed by fallible fetch and `symbolic-ref` calls with no cleanup.

## Repro

Manual / `cargo test`: a test that makes the drive repo's `objects` unreadable, calls
`to_local`, and asserts `local/tool/.git` is gone afterwards.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
