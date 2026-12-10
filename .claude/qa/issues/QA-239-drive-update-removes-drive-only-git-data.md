---
id: QA-239
title: "Update drive" removes git notes, custom refs and remotes made on the drive copy, with no warning
status: verified
severity: major
kind: bug
area: projects/drive-sync
mode: backend (drive_sync functions run directly, not through the UI)
found: 2026-11-30
---

## Use case

Update the drive copy from this PC without losing work that exists only on the drive.

## Steps

1. Copy a repo to the drive.
2. On the drive copy add a `git notes` entry, a ref `refs/keep/wip` and a remote.
3. Change something on the PC and update the drive (no force).

## Expected

The drive-only data is kept, or the update refuses and says why.

## Actual

Status says `InSync`, then `DriveBehind`. The update returns no conflicts, failures or notes,
and all three are gone. A commit reachable only from such a ref would be lost too (inferred,
not reproduced).

## Evidence

Developer pass, reproduced with the real functions; not re-checked by the lead.
`drive_sync.rs:582-625` (only heads, HEAD and stash tracked), `:1837-1845`, `:1992-2002`.
The header comment at `:14` admits this only for tags.

Decision needed: carry drive-only refs back, or refuse the update.

## Repro

`.claude/qa/scripts/QA-239.rs` (see QA-238 for how it was run).

**Owner decision (2026-12-04):** warn with a list first. Before an update would remove drive-only refs, notes or remotes, show exactly what will go and ask to confirm. Nothing is carried or deleted silently.

## Fix

Root cause: `to_drive` (drive_sync.rs, the sweep at the "Nothing extraneous is deleted" block) mirrors git bookkeeping and deletes every drive file the PC lacks, while `tips()` (:582-625) only compares heads, HEAD and stash. Drive-only refs (custom refs, notes, tags, remote-tracking refs) and remotes went silently.
Fix (owner decision: warn with a list first): new `drive_only_git()` lists, per repo on the drive that also exists on this PC, the refs (not refs/heads, not refs/stash) and remotes the PC lacks; notes show as `note refs/notes/...`. `to_drive_confirmed(.., confirmed, ..)` returns early, before writing anything, with `DriveSyncResult.pending_removals` filled and `files_copied` 0 unless `force` (Overwrite drive has its own destructive confirm) or `confirmed`. `to_drive` stays as the unconfirmed wrapper. The RPC takes optional `confirm_removal`. UI: `apply()` in DriveSync.svelte shows `confirmAction` (destructive) listing the items; Confirm re-sends with `confirmRemoval=true`, Cancel leaves the drive untouched and shows "Not updated" plus the list in the row (also applies per project in bulk copy).
Files: src-tauri/portal-core/src/domains/projects/drive_sync.rs, drive_sync/tests.rs, src-tauri/src/domains/projects/drive_sync_commands.rs, src/lib/domains/projects/api/driveSyncApi.ts, components/DriveSync.svelte, generated/DriveSyncResult.ts. Worktree D:/projects/portal-desktop-qa-drive, branch fix/qa-239-drive-warn-refs, uncommitted.
Checks: cargo test --lib drive_sync 55 passed (new drive_only_git_data_needs_confirmation covers note, ref and remote: refused without flag, nothing touched; with flag proceeds and they are gone); QA-238 pull tests still pass; cargo check --all-targets (portal-core) and cargo check (src-tauri) clean, no clippy hits in drive_sync; pnpm check 0 errors; eslint and prettier clean on touched TS/Svelte.
Not covered: a ref that exists on both sides with different commits is not flagged (PC fetches would false-positive). Other ids: none.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Backend only, so it stays `fixed`. Built a throwaway crate (D:/build/cargo/qa239, path dependency on the integration portal-core, scratch folders only). Unconfirmed `to_drive_confirmed`: files_copied=0, pending_removals=["ref refs/keep/wip","note refs/notes/commits","remote other"], the drive's note, ref and remote all still there, status DriveBehind (= Cancel). Confirmed: files_copied=24, pending_removals=[], the three are gone, status InSync. The original `QA-239.rs` (unconfirmed `to_drive`) now returns "Not updated: these exist only on the drive and would be deleted." and keeps everything. NOT tested: the DriveSync.svelte confirm and cancel. `drive_sync_drives` lists real drives only and `drive_sync_apply` rejects any other path, so the UI could not be driven without writing to a real drive. Needs a manual run with a disposable USB stick, or a way to inject a drive.

## Verification (2026-12-09)

2026-12-09, mode tauri UI over a plain-folder drive (harness exe over f192de15, see the method note above), script `drive-live.mjs 239`. This is the part the 2026-12-04 verification could not do (the confirm and cancel in `DriveSync.svelte`).
Fixture: PC repo with one commit, finished copy on the folder drive; on the drive copy `git notes add -m "qa note" HEAD`, `git update-ref refs/keep/wip HEAD`, `git remote add other https://example.invalid/qa239.git` (never contacted);
then a commit on this PC so the drive is behind.
- "Update drive" opens an alert dialog titled "Delete drive-only git data": "Updating the drive copy deletes this git data that exists only on the drive: ref refs/keep/wip note refs/notes/commits remote other Continue?", buttons "Cancel" and a red "Update and delete". Nothing was deleted while it was open.
- Cancel: the row reads "Drive is 1 commit and 1 file behind | Not updated: drive-only git data would be deleted. | ref refs/keep/wip | note refs/notes/commits | remote other", button "Update drive" still there; on the drive the note, the ref and the remote are all still present and the drive still has 1 commit (nothing copied).
- Press again and "Update and delete": the app re-sent the apply with `confirmRemoval=true` (calls seen: toDrive/false/false, toDrive/false/false, toDrive/false/true); the row reads "In sync | Copied 27 files (26.7 KB)"; note, ref and remote are gone from the drive copy.
Result: holds. One defect in the dialog's presentation, filed as QA-377: the list is run together into the sentence (line breaks collapsed), so "note refs/notes/commits remote other Continue?" reads as one run-on.
Not tested: the same confirm per project in bulk copy; a ref that exists on both sides with different commits (not flagged by design, see `## Fix`).
(A "[before]" look of the row in my run read "Checking..." because the status had not come back yet on a loaded machine; the first screenshot shows that, do not cite it.)
Screenshots: `QA-239-after-confirm-dialog-lists-drive-only-git-data.png`, `QA-239-after-cancel-not-updated-row.png`, `QA-239-after-confirmed-update-in-sync.png`. (`QA-239-after-drive-card-before-update.png` shows "Checking...".)
Recorded on the board from the qa-tester's report of the same day (QA loop 3); the board could not be written from that session group when the test ran.
