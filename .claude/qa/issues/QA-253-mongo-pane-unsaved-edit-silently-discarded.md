---
id: QA-253
title: Clicking another document (or applying a filter) throws away the unsaved text in the Mongo editor without asking
status: open
severity: minor
kind: ux
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Edit a long document, mis-click the next row in the list.

## Steps

`node .claude/qa/scripts/QA-253.mjs`: open a document in `portal_qa_scratch.qa_many`, type a new body in the editor,
click the next row.

## Expected

Either a "Discard changes?" confirm (the project uses `confirmAction()` for this kind of thing) or the edit is kept /
marked as modified.

## Actual

`pick(d)` overwrites `draft` unconditionally; there is no dirty state, no dialog. The edit is gone (`dialogs asking about
unsaved changes: 0`). By the code the same happens on Enter in the filter box (`applyFilter` clears the selection) and
on "New document" while another draft is open (not exercised). Nothing shows that the editor holds unsaved changes either.

## Evidence

`.claude/qa/shots/QA-253-before-unsaved-edit-silently-replaced.png`; repro output
`BUG: unsaved edit discarded without a prompt`.

- Also affects Redis (2026-12-03): typing in the string editor and then clicking another key row and back restores the server value (`"tiny"`), and clicking `New key` clears the editor draft; no prompt in either case (`redis-also-affects.mjs`, line `QA-253 (Redis)`).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-253.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
