---
id: QA-290
title: Settings > Learning records Terminal commands verbatim but offers no way to delete one item or forget everything; the only per-row control is an unlabelled star
status: verified
severity: major
kind: ux
area: settings/learning
mode: tauri
found: 2026-12-04
---

## Use case

I read what Portal has learned about me and decide I do not want a particular entry (or any of it) kept.

## Steps

1. Settings > Learning. Read "How learning works" (good), then scroll to "What Portal has learned" > Learned (75).
2. Look at the rows, e.g. `You ran "tell me a joke" in the Terminal`, `You ran "$input = Read-Host -Prompt ..." in the Terminal`.
3. Look for a way to remove a row, or remove everything. Check "Stored data".

## Expected

A per-row Delete (or "Forget this"), and a "Forget everything" with a confirmation. Terminal command text can contain secrets, so removal matters more than for framework names.

## Actual

- Each row has only "Show raw" and a black star at the top right. The star is a "Protect from cleanup" button (tooltip only; no visible text, no pressed state, and the same filled star on all 75 rows), so you cannot tell which rows are protected or what the star does.
- "Stored data" > "Clean Up" is greyed out ("0 activity entries and 0 learned items are old or rarely useful"), so there is nothing I can delete.
- The only off-ramp is the on/off switch, which stops recording (see QA-286, known) but does not remove anything already stored.
- "How learning works" says the learned items travel with the Online sync backup (QA-284), so an entry I cannot delete also cannot be taken back from the backup.

Principle: user control and freedom; privacy controls must include erase, not just stop.

## Evidence

`.claude/qa/shots/QA-290-before-learned-items-cannot-be-deleted.png` (star and "Show raw" are the only row controls), `.claude/qa/shots/sweep-settings-learning-remembers-section.png` (Clean Up disabled).

## Repro

Manual, steps above. Did not press the star (would change instance data).

## Fix

Per the owner decision. Root cause: no delete command or control existed for learned data; the only row control was an icon-only star.

- Each Learned row has "Forget this" (no confirmation) and a labelled "Protect from cleanup" switch that shows its state (replaces the star and its badge). Forgetting an item also deletes the activity entries holding it: those with the same data (a Terminal command), and the saved-project entry with the same field value for the same stack (a build command, a port). The toast says how many went and that Terminal command history is not touched.
- "Forget everything" under Stored data, with a destructive confirmation: deletes learned patterns (protected ones too), activity and learned preferences, in one transaction; learning settings and Terminal history stay. The toast says how much went.
- Both overwrite what they delete (`PRAGMA secure_delete` on the deleting connection) and then truncate the write-ahead log. Not covered: stale copies left in free space by ordinary deletes and updates made before this.
- Future sync snapshots are `VACUUM INTO` copies of the live DB, so deleted rows are not in them. Backups already uploaded keep their copy (said in the confirmation).
- Clean Up: the backend now reports how many learned items it removed (it always reported 0), counts activity trimmed over the cap, and lists any step that failed; the toast reports merged duplicates apart from removals and shows failures (the background cleanup does too).
- New rpc `forget_learned_pattern` (returns the number of activity entries removed), `forget_all_learning`.

Files: `src-tauri/portal-core/src/domains/learning/{repositories/*_repository.rs,services/memory_manager.rs}`, `src-tauri/src/domains/learning/commands.rs`, `src-tauri/src/lib.rs`, `src/lib/domains/learning/{api,utils,types,services/learningService.ts}`, `src/lib/domains/settings/components/{LearningSettings.svelte,learning/{LearningDashboard,LearningPatternsTab,LearningMemoryUsage}.svelte,learning/describe.ts}`.

Checks: portal-core tests on a temp DB (forget one, forget everything keeps settings, a forgotten command is not in the next snapshot), vitest `describe.test.ts`, `cargo check`, `pnpm check`, eslint and prettier on the touched files. Not run in the app.

## Verification

2026-12-07, mode tauri, instance 2. Page Settings > Learning; database read before and after each action.
- "Forget this" (no confirmation) on a Terminal command with 2 activity entries: row and both entries gone
  (DB and `get_all_patterns` / `get_recent_events`), toast "Forgotten. Also removed 2 activity entries
  holding it. Terminal command history is not touched."; its 2 history rows stayed. Same on a protected row,
  and on "build with cargo build" (also removed the saved-project activity entry). The protected row's text
  was not in the raw DB file afterwards and no -wal file was present.
- "Protect from cleanup" switch (labelled, toggled with Space): toast, is_important 1, still on after leaving
  the page and returning.
- Clean Up with seeded rows (2 weak, 1 weak but protected, 3 identical, 3 activity entries 200 days old):
  toast "Removed 2 learned items and 3 activity entries. Merged 2 duplicates" matches the DB (134 to 130,
  273 to 270); the protected weak row stayed.
- "Forget everything": dialog states what goes and stays; Escape and Cancel change nothing; confirm gave
  "Forgot 127 learned items, 267 activity entries, 1 learned preference". Patterns 0 (one was protected),
  activity 0; ml_enabled, level (deep) and the sync switch (on) kept; Terminal history 4 rows unchanged.
- Forgotten items are not in the next snapshot's learned tables (see QA-284; saved terminal screens are a
  separate store, QA-340).
Shots: `.claude/qa/shots/QA-290-after-protect-switch-on.png`, `.claude/qa/shots/QA-290-after-forget-this-toast.png`, `.claude/qa/shots/QA-290-after-clean-up-toast.png`, `.claude/qa/shots/QA-290-after-forget-everything-confirm.png`, `.claude/qa/shots/QA-290-after-forget-everything-done.png`. Not tested: failed-cleanup toast, dark theme, 1024x600.

## Owner decision (2026-12-06)

Unblocked by the QA-284 decision (a sync switch, default off). Build a per-row Delete ("Forget this"), a "Forget everything" with a confirmation, and replace the unlabelled star with a labelled protect toggle that shows its state. Deletion must also drop the row from future sync snapshots.
