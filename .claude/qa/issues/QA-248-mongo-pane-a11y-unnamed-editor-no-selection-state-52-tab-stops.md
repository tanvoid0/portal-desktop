---
id: QA-248
title: Mongo pane accessibility - JSON editor has no accessible name, selection is not exposed, 52 Tab stops before the editor
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
