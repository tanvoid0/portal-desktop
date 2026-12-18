---
id: QA-390
title: Leaving the Database page (nav link or browser back) with unsaved text in the Mongo editor loses it without a prompt
status: fixed
severity: minor
kind: ux
area: database/mongo
mode: tauri
found: 2026-12-10
---

## Use case

Edit a long document, then click a nav entry (or Back) by mistake. QA-253 added the "Discard changes?" confirm for
every in-page path; this is the one the Fix section lists as "not covered".

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-390.mjs`. By hand: open a Mongo document, type in the editor (the
   "Unsaved changes" marker shows), click Overview in the sidebar, then go Back.

## Expected

A "Discard changes?" confirm before leaving (SvelteKit `beforeNavigate` + `confirmDiscardEdits()`), or the draft kept so
coming back shows it again.

## Actual

No dialog (`dialogs asking: 0`); the app navigates to Overview. Going back shows the Database page with
"Select a table or view." - the collection selection and the typed text are gone.

## Evidence

`.claude/qa/shots/QA-390-before-left-database-page-with-unsaved-edit-2.png` (on Overview, no prompt),
`QA-390-before-back-on-database-page-edit-gone.png`; repro output `BUG: unsaved edit lost on leaving the page, no prompt`.
The coder noted this gap in QA-253 `## Fix` ("leaving the page through the nav is not guarded"); filed so it is not forgotten.
The same applies to the Redis editor (not tested here). If the owner wants no guard on app-wide navigation, close this as a
product call.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-390.mjs` (uses `portal_qa_scratch.qa_stale`; the script leaves the one seeded document there).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
