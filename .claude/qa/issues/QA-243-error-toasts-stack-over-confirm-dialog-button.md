---
id: QA-243
title: Never-dismissing error toasts stack on top of the confirm dialog and cover its Confirm button
status: open
severity: minor
kind: ux
area: database/mongo (toast stack is app-wide)
mode: tauri
found: 2026-12-03
---

## Use case

Insert, edit or delete Mongo documents; some attempts fail (a duplicate `_id` is the commonest
mistake) and the owner retries.

## Steps

1. `node .claude/qa/scripts/QA-243.mjs` (window 1280x800): inserts `{"_id":"str-id", ...}` three times
   so it collides, then opens a fourth Insert dialog. By hand: editing on, New document, paste a
   document with an existing `_id`, Insert, Confirm - three times - then open another Insert dialog.

## Expected

The dialog's Confirm / Cancel stay reachable. Error toasts should not sit on top of a modal's actions
(smaller footprint, line clamp with "details", or hide/offset while a dialog is open).

## Actual

Error toasts use `duration: 0` (`toastStore.ts:102`, "Don't auto-dismiss errors") and render in a
container at `z-60`, above the dialog's overlay (`z-50`). Each Mongo failure toast is 7-9 lines
(see QA-242), so after two or three failures the stack reaches the dialog and the repro reports
`Confirm centre is covered by: a toast`; Playwright's own click on Confirm times out with
"`<div role=alert ...> subtree intercepts pointer events`". A mouse user has to find and press each
toast's small "Close notification" button before the dialog works.
The toasts also cover the "New document" button.

## Evidence

`.claude/qa/shots/QA-243-before-toasts-cover-confirm.png`,
`sweep-database-mongo-error-toasts-stack-over-confirm.png` (two toasts already hide Confirm at 1280x800).

- Also affects Redis (2026-12-03): Redis write failures use the same never-dismissing toasts (three refused `New key` attempts left three stacked toasts, `[role=alert]` count 3; they carry over into the next dialog). Redis errors are two lines, so three did not yet reach the Confirm button at 1280x800 (`coveredBy: null`) - the cover happens a few toasts later. Shot `.claude/qa/shots/QA-243-also-redis-three-toasts-over-confirm-dialog.png`; `redis-also-affects.mjs`.
- Also affects the Redis pane's "New key" button (2026-12-03 verify round): two refused Save/Delete toasts (ACL user without `@transaction`) sit over the
  button at the top right of the pane and intercept its clicks (Playwright: `<div ... toast> from <div aria-label="Notifications"> subtree intercepts pointer events`);
  shot `.claude/qa/shots/QA-255-after-acl-user-without-transaction-edit-refused.png`, `QA-255h.mjs`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-243.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
