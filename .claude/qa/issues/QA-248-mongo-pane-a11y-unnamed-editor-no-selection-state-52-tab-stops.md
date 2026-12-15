---
id: QA-248
title: Mongo pane accessibility - JSON editor has no accessible name, selection is not exposed, 52 Tab stops before the editor
status: verified
severity: minor
kind: a11y
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Browse and edit documents with the keyboard / a screen reader.

## Steps

`node .claude/qa/scripts/QA-248.mjs` (fixture collection `qa_many`, 101 documents; page 1 lists 50).

## Expected

- The filter box and the JSON editor have real labels ("Filter documents (JSON)", "Document JSON").
- The selected document row / collection expose their state (`aria-current` or `aria-pressed`).
- Reaching the editor does not need one Tab per document (roving tabindex / listbox), or there is a skip target.

## Actual

Accessibility tree of the Data panel:

```
- 'textbox "Filter, e.g. {\"status\": \"active\"} — Enter to apply"'   <- name is the placeholder only
- textbox: "{ \"_id\": { \"$oid\": \"6b1058c13126016ececbbd83\" }, ... }"  <- no name at all (value only)
- button "Save" / button "Next"
selected document row ARIA state: {"pressed":null,"current":null,"selected":null}
selected collection button ARIA state: {"pressed":null,"current":null}
Tab presses from the filter box to the JSON editor: 52
```

Visual-only selection (a secondary background) is the only cue. "9 documents", "Page 2" and the error / empty
text are not in a live region, so an action's result (new total after a delete, "No documents.") is not announced.
Positive: Prev / Next / New document / Save / Delete are real named buttons; the confirm dialog moves focus into
itself and Tab goes to Cancel first (Confirm is not the default), Esc cancels, focus returns to the trigger;
the source edit switch is labelled "Enable editing for <source>".

## Evidence

`.claude/qa/shots/QA-248-before-mongo-pane-a11y.png` plus the tree above (printed by the repro).
`MongoPane.svelte:149-154` (Input, placeholder only), `:188-194` (Textarea, no `aria-label`), `:170-178` (row buttons).

- Also affects Redis (2026-12-03): the selected key row has no `aria-pressed`/`aria-current`/`aria-selected` (state is colour only), the value textarea has no accessible name (TTL box and pattern box rely on placeholders), and with the first page of 500 keys listed it takes 504 Tab presses from the pattern box to reach the editor (the list precedes it in DOM order; after Load more the count grows by 500 per page). `redis-also-affects.mjs`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-248.mjs`

## Fix

Root cause: the Mongo pane was built from plain buttons and bare inputs: the filter box had only a placeholder, the
JSON editor had no accessible name, every document row was its own Tab stop with colour-only selection, and counts
and errors were not in live regions.

Mongo side (`MongoPane.svelte`, `SourceNode.svelte`, helpers in `utils/mongoPane.ts`):
- Filter box named "Filter documents (JSON)", editor named "Document JSON".
- The document list is a listbox: `role=option` rows with `aria-selected`, one Tab stop, Arrow / Home / End move
  within it. Tab presses from the filter box to the editor: 52 -> 3.
- Selected sidebar entries (source, database, collection) expose `aria-current`.
- Count, "Page N" and "No documents." are live regions (the status element is always rendered, text filled in);
  errors use `role="alert"`.
- Review round: docs query uses `placeholderData: keepPreviousData` so Next keeps focus when the page changes.

Redis half (`RedisPane.svelte`): `aria-current` on the selected key row; `aria-label` on the value box, TTL box and
pattern box. NOT done: the Redis 504-Tab-stop count (list precedes the editor; needs a listbox like Mongo).

Checks: vitest database utils 43 passed; `pnpm check` 0 errors 0 warnings; eslint and prettier clean on the files.
Also fixes (part): QA-252 (error alerts), QA-250 (live-region count).
Not covered: Redis part was not run against a Redis server (none available).

## Verification

Written into this file by the lead from the batch-4 session notes (that session could not edit `.claude/` and could not commit; the lead committed its work).

date: 2026-12-15
mode: browser on http://localhost:1420 (Edge via Playwright, real backend through the vite proxy on the dev daemon 18421, vault locked). Not the desktop window.
verdict: VERIFIED

#### Rerun (original steps reimplemented against 1420; old script uses CDP)
Fixture: existing `portal_qa_scratch.qa_many` (101 docs). The only write: the "Enable editing for database portal_qa_scratch" switch was turned on to count Tab stops, then turned back off.

- Filter box: accessible name "Filter documents (JSON)" (placeholder kept as hint only).
- Editor: textbox "Document JSON". Pane title h2 `portal_qa_scratch.qa_many`.
- Document list: `listbox "Documents in portal_qa_scratch.qa_many"`, 50 `option`s, `aria-selected` on every option (exactly one true after a pick), exactly one `tabindex=0` (49 are -1).
- Tab presses filter -> editor: read-only 2 (option, editor); editing on 3 (New document, option, editor). Was 52.
- Arrows from option 0: Down,Down,Up,End,Down,Home,Up -> 1,2,1,49,49,0,0 (clamped). Roving stop follows focus (Tab from option 3 -> editor, Shift+Tab -> option 3). Enter and Space on a focused option select it (aria-selected moves, editor loads).
- Sidebar: selected collection button `aria-current="true"`; others none; moving to a SQL table moves it (agent_events true, qa_many back to null).
- Live regions: `role=status` "101 documents", "Page 1", the empty-page status ("No documents." after filter `{"n": -5}`), `role=alert` "Query failed ... invalid JSON" for filter `{bad`.
- Next keeps focus: Enter on Next -> page 2, focus still on Next, page label "Page 2", list replaced, open document closed. Prev -> focus stays on Prev.
- Light and dark, 1280x800.

Shots: QA-248-after-document-list-keyboard.png, QA-248-after-pagination-last-page.png, QA-248-after-filter-error-alert.png, QA-248-after-selected-vs-focused-row-dark.png (all in .claude/qa/shots/ and this folder).

#### Not verified / caveats
- Redis part of the issue (selected key row, value textarea name, TTL/pattern labels, 504 Tab stops): there is no Redis source on this instance. Not tested.
- Screen-reader output not heard; judged from the accessibility tree and activeElement.
#### Observations (not the issue, not blocking)
- On the last page (page 3 of qa_many) pressing Enter on Next disables it and focus drops to `<body>` (activeElement = BODY). A keyboard user loses their place; Shift+Tab then lands on Prev. Suggest a new minor a11y issue (keep focus on the page controls, e.g. move it to Prev or use aria-disabled like Retry).
- Dark theme: the focus ring on an option is dark navy on near-black, selected row is only a slightly lighter fill; legible but low contrast.
