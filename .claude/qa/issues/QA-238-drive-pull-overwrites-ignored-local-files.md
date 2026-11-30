---
id: QA-238
title: Drive sync "Update this PC" / "Merge into this PC" silently overwrites git-ignored local files
status: fixed
severity: blocker
kind: bug
area: projects/drive-sync
mode: backend (drive_sync functions run directly, not through the UI)
found: 2026-11-30
---

## Use case

Bring work done on the drive copy back to this PC without losing anything here.

## Steps

1. `local.env` is git-ignored. Copy the project to the drive.
2. On the drive copy: `git add -f local.env`, commit. (Same when a once-ignored file such as
   `.env` or `.vscode/settings.json` starts being tracked.)
3. On the PC, edit `local.env`.
4. Pull from the drive.

## Expected

The file changed on both sides, so it is reported as a conflict and the PC's text survives.

## Actual

Status before the pull is `Diverged`. The pull returns `InSync`, no conflicts, no failures.
`local.env` holds the drive's text. No git object holds the PC's text, so it is unrecoverable.
The button has no confirm dialog and no test covers this.

## Evidence

- Developer pass: ran the real `drive_sync` functions on scratch folders (`QA-238.rs`).
- Lead: confirmed that plain `git merge --ff-only` (git 2.45.1) overwrites an ignored file.
- Code: `src-tauri/portal-core/src/domains/projects/drive_sync.rs:2137` (`merge --ff-only`) and
  `:2211` (`merge --no-edit`). The doc comment at `:2296` promises local work is never
  destructively overwritten.
- Fix direction: `--no-overwrite-ignore` protects a fast-forward but not a true merge, so a
  pre-check is needed (incoming paths that exist locally with other content become conflicts).

## Repro

`.claude/qa/scripts/QA-238.rs` is the source of a throwaway program linked against
portal-core; argument is a scratch folder that does not exist yet.

## Fix

2026-11-30. Root cause: git treats ignored files as disposable, and `pull_repo` merged without
looking. A true merge could also write over one through folder-rename detection.

- `drive_sync.rs`: `overwritten` / `keep_untracked` refuse, before git touches anything, when what
  git would check out replaces something it does not track (file, folder where a file lands, or the
  reverse). A true merge is first computed with `git merge-tree --write-tree`; a conflict is now
  reported without running the merge. Fast-forward also passes `--no-overwrite-ignore`.
- Behaviour change: diverged branches now need Git 2.38 or later, and say so otherwise.
- 7 tests added in `drive_sync/tests.rs`; 53 drive sync tests pass.
- The folder-rename gap was found by an independent review of the first version of the fix.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
