---
id: QA-393
title: 'Error toasts still cover and take clicks on top-right page buttons (New Task, New document, Redis New key), and a faded toast paints over Confirm at 1024x600'
status: verified
severity: polish
kind: bug
area: shell/toasts
mode: browser
found: 2026-12-19
---

## Use case

An error toast is on screen (errors never auto-dismiss) and I want to press a button at the top right of the page.

## Steps

1. Cause two or three failures that raise error toasts (for example refused Redis Save or Delete).
2. Try to click `New key`, `New document` or `New Task`.

## Expected

The page's own buttons stay reachable while toasts are up. In a dialog at 1024x600 no toast paints over Confirm or Cancel.

## Actual

The toast stack sits over the top-right of the page and intercepts pointer events. At 1024x600 with a dialog open, a faded toast can still paint over the Confirm label (clicks pass through).

## Evidence

Split from QA-243 residuals 1 and 2. Shots: `.claude/qa/shots/QA-243-probe-header-button-under-toasts.png`.

## Fix

Decided 2026-12-19. `toast-container.svelte`: the stack now defaults to `bottom-right`, so it no longer sits over New Task, New document and Redis New key at the top right (only the cards take clicks; errors still never auto-dismiss). While a centred dialog or alert dialog is open the stack drops to z-index 40, under it, so a toast cannot paint over Confirm at 1024x600; sheets are excluded on purpose (QA-195). Checks: `pnpm check` 0/0, eslint and prettier clean, `toastStack.test.ts` passes. Not seen live. Risks for the tester: the bottom-right stack could cover a page's bottom-right Save bar or the composer send button; an error toast raised inside a dialog sits under the overlay (dimmed) until the dialog closes.

## Verification

First pass 2026-12-19: reopened (the bottom-right stack covered Cancel, Create Document and the empty-state buttons at 1024x600). Reworked: one card (max-w-xs, text-xs) at the right end of the app-bar row beside the bell, with a compact "N more errors" / "Dismiss all" column; errors still never auto-dismiss; z-40 under centred dialogs, sheets excluded.

Second pass 2026-12-19, Playwright with Edge on the dev app: 1, 3 and 6 error toasts at 1280x800, 1024x600 and 800x600 on documents/create, tasks, projects, ai/coder and settings/languages; `elementFromPoint` found no toast covering a header or main control (the few covered ones were page layout, not the stack). "N more errors" expands all cards, "Dismiss all" clears them. A real Delete-task confirm with 6 toasts up: Cancel and Delete reachable at 1024x600 and 800x600. Limit: an error toast raised inside a dialog sits under the overlay (z 40 vs 50), dimmed and unreadable until the dialog closes. Not tested: Redis and Mongo pages (none in dev data). Notes: `qa-batch-11-notes\C.md`.
