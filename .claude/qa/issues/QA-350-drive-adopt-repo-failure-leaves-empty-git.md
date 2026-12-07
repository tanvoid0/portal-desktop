---
id: QA-350
title: A failed "Merge into this PC" of a repository that exists only on the drive can leave an empty .git behind
status: verified
severity: major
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
`git fetch`. If a later step fails, the `?` returns and nothing removes the `.git` it just
created, which blocks any later adopt. The leftover repository has HEAD on git's unborn default
branch and no `origin`. After a transient fetch failure the next status is `LocalBehind`, not
`Error`. If the failure persists, `compare` errors and the row turns `Error` ("Cannot check the
drive copy"), whose only offered action is "Overwrite drive": that deletes the drive repo's
history in favour of the empty local one.

Seen while fixing QA-240, which now refuses to adopt a drive-only repo from an unfinished copy,
so that path is closed; a finished copy that fails to fetch still reaches it.

## Evidence

`adopt_repo` in `src-tauri/portal-core/src/domains/projects/drive_sync.rs`: `git(&["init", "-q"])?`
followed by fallible fetch and `symbolic-ref` calls with no cleanup.

## Repro

Manual / `cargo test`: a test that makes the drive repo's `objects` unreadable, calls
`to_local`, and asserts `local/tool/.git` is gone afterwards.

## Fix

Root cause: `adopt_repo` had no cleanup for the fallible steps after `git init`.

Fix, `src-tauri/portal-core/src/domains/projects/drive_sync.rs`: the build steps moved to
`create_repo`; on any error `adopt_repo` removes `.git` (`unlock_tree` clears the read-only bit
on git objects first), then the folders that call made, the repository's and any missing parents,
deepest first and only while empty, so anything written there during a long fetch stays. If
removing `.git` fails, the failure line says to remove it by hand. Notes about the repository are
shown only when it was created; its conflicts and failures always are. The guard now needs `.git` to be positively absent, so only a
`.git` made by this call is ever removed. The repository's working files are still copied as
plain files by the file pass, and a later merge can adopt it.

Since QA-240's review fixes, an unfinished copy started by this PC also adopts, so that path
relies on this cleanup too.

Test: `a_failed_adoption_leaves_no_repository_behind` (a drive-only nested repository with one
blob deleted, failing at the first fetch and, with a stash, after objects had arrived; also that
missing parent folders go). It failed before the fix because the folder stayed. `cargo test --lib drive_sync` -> 65 passed, 0 failed;
`cargo check --lib` clean for `drive_sync`.

## Verification

2026-12-07, mode tauri UI over a plain-folder drive (same setup as QA-240), main 33d91858 +
working tree. **Result: verified.**

`QA-350.mjs`: a drive-only repository with one object hidden, pulled with "Update this PC", for
(a) failure at the first fetch, (b) failure after objects arrived (stash blob), (c) nested under
`deep/er/` that this PC lacked. Each time the row showed `<repo>: error: git upload-pack ...`, no
`.git` was left, the project repository was unchanged, a second attempt did the same (the row
never turned "Cannot check the drive copy"), and once the object was back the next pull created
the repository. As the Fix says, the working files arrive as plain files meanwhile.
Shots: `.claude/qa/shots/QA-350-after-failed-adopt-*.png`.

Not tested: the command layer, a failure while removing `.git` (the "remove it by hand" line).
