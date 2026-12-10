---
id: QA-377
title: 'Confirm dialog collapses line breaks: the list of drive-only git data to be deleted runs together in one sentence'
status: open
severity: minor
kind: ux
area: projects/drive-sync (shared confirm dialog)
mode: tauri
found: 2026-12-09
---

## Use case

"Update drive" is about to delete git data that exists only on the drive and the owner decided (QA-239) it must show exactly what will go and ask first.

## Steps

External drive tab, a project whose drive copy has a note, a custom ref and a remote the PC lacks (see QA-239 verification), press "Update drive".

## Expected

One item per line, e.g. "ref refs/keep/wip", "note refs/notes/commits", "remote other", as the message is written (`\n\n` before the list, `\n` between items, `\n\n` before "Continue?").

## Actual

The dialog shows "Updating the drive copy deletes this git data that exists only on the drive: ref refs/keep/wip note refs/notes/commits remote other Continue?" as one paragraph. Items are not separated, so "note refs/notes/commits remote other" is hard to
parse, and with many refs it would be a wall of text on the one dialog that exists to show the list.

**Cause (from code):** `src/lib/components/ui/confirm-dialog.svelte:39` renders `<AlertDialogDescription>{request.message}</AlertDialogDescription>`, and the description has no `whitespace-pre-line`, so `\n` collapses. `DriveSync.svelte:61` builds the message with `\n\n` and `.join('\n')`.
Same pattern in code, not seen live (so not claimed): `confirmAction` messages with `\n\n` in `src/lib/domains/disk/components/cleanupTabState.svelte.ts:270-271`, `DevToolsTab.svelte:203`, `SweepDialog.svelte:131` (disk cleanup confirms that tell what is permanently deleted).

**Fix direction:** `whitespace-pre-line` on the confirm dialog description (fixes every caller), or pass the list as separate lines.

## Evidence

`.claude/qa/shots/QA-239-after-confirm-dialog-lists-drive-only-git-data.png`; repro `CDP_PORT=9223 QA_DSHARNESS=... QA_DRIVE_WORK=... node .claude/qa/scripts/drive-live.mjs 239` prints the collapsed text on its "dialog:" line.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
