---
id: QA-245
title: Paging with Prev / Next leaves the previous page's document open in the editor, with no row highlighted
status: verified
severity: minor
kind: bug
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Page through a collection, opening documents.

## Steps

1. `node .claude/qa/scripts/QA-245.mjs` (uses `portal_qa_scratch.qa_many`, 101 documents). By hand:
   open a collection with more than 50 documents, click the first document, click Next.

## Expected

Paging clears the selection (as applying a filter does) or at least the editor and the list agree.

## Actual

The list shows page 2 but the editor still holds the page-1 document (`...bd82` while page 2 starts at
`...bdb4`), and nothing in the list is highlighted. With editing on, Save / Delete still act on that
off-screen document (the confirm dialog does show its `_id`, which is the only clue).
`MongoPane.svelte`: `applyFilter()` sets `selected = null`, but the Prev / Next handlers (`page += 1`) do not.

## Evidence

`.claude/qa/shots/QA-245-before-stale-document-after-next-page.png`,
`sweep-database-mongo-stale-editor-after-next-page.png` (the same on a real collection, read-only).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-245.mjs`

## Fix

Root cause: paging changed `page` but left `selected` on the document from the previous page, so its draft stayed in the editor.

Change (commit 79d1ff2b): `goToPage(delta)` in `MongoPane.svelte` clears `selected` together with the page change; Prev and Next both use it.
File: `src/lib/domains/database/components/MongoPane.svelte`.
Gates before commit 79d1ff2b: prettier, eslint, check-shadcn-ui and vitest on its paths, whole-tree `pnpm check` 0 errors / 0 warnings, `cargo clippy --all-targets -- -D warnings` and `cargo test --lib database_explorer::mongo::` in a clean worktree; two independent reviewer rounds, their defects fixed. Not yet re-checked in the running app.

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11 in a clean worktree; the fix commit 79d1ff2b is an ancestor).

Ran:
- `CDP_PORT=9223 node .claude/qa/scripts/QA-245-verify.mjs` (a copy of QA-245.mjs with the verdict text and shot name changed): `portal_qa_scratch.qa_many`, 101 documents. Opened the first document, pressed Next. Page 2 lists `6b1a25d2...206f` first, the editor area says "Select a document.", no row highlighted, `Prev` enabled, label `Page 2`. Verdict line: `ok: selection cleared on paging`.
- `CDP_PORT=9223 node .claude/qa/scripts/QA-245-254-edges.mjs`, part A: Next, open a document on page 2, Prev. Lands on page 1, editor closed ("Select a document."), 0 highlighted rows. So Prev and Next both clear it.
- Neighbourhood: a dirty editor plus Next asks "Discard changes?" first, and Cancel stays on page 1 with the text intact (QA-253 verify script).
Result: fixed. Screenshot: `.claude/qa/shots/QA-245-after-paging-clears-editor.png`.
