---
id: QA-290
title: Settings > Learning records Terminal commands verbatim but offers no way to delete one item or forget everything; the only per-row control is an unlabelled star
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
