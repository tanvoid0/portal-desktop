---
id: QA-251
title: At 800-1024 px wide the Database page leaves only ~215-440 px for the Mongo pane (editor ~200 px at the minimum window)
status: open
severity: minor
kind: ux
area: database
mode: tauri (viewport emulated over CDP; the real window was not resized)
found: 2026-12-03
---

## Use case

Use the explorer in a narrow or minimum-size window (800 px, 1024x600).

## Steps

`node .claude/qa/scripts/QA-251.mjs` (selects `portal_qa_scratch.qa_docs`, opens a document, measures at 800x640, 1024x600, 1280x800).

## Expected

Per the project's responsive rule, nothing fixed-width squeezes the content: the sidebar split should stack, or the
document list / editor should stack until there is room.

## Actual

Measured widths of the data pane (`section`), filter box and JSON editor:

| viewport  | section | filter | editor |
| --------- | ------- | ------ | ------ |
| 800x640   | 214     | 214    | 214    |
| 1024x600  | 438     | 209    | 202    |
| 1280x800  | 678     | 450    | 442    |

The page grid goes two-column at `md` (768 px) with a `clamp(16rem, 22vw, 24rem)` aside, but the app's own
left sidebar already takes ~250 px, so at 800 px the pane is 27% of the window: the filter placeholder is cut
(`Filter, e.g. {"status":`), "9 documents" and "New document" drop to a second line, the page title truncates to
"Database Ex...". At 1024 px (`lg` breakpoint hit) the document list takes 14rem and leaves a ~200 px editor with
wrapped JSON (`"507f1f77bcf86cd799439` / `011"`). No horizontal scroll, nothing overlaps - it is just cramped.
At 3000 px wide the content is capped and centred correctly (`sweep-database-mongo-pane-ultrawide-3000.png`).

## Evidence

`.claude/qa/shots/QA-251-before-pane-narrow-800.png`, `QA-251-before-pane-min-1024x600.png`,
`sweep-database-mongo-pane-ultrawide-3000.png`.
Candidates: `+page.svelte:119` (`md:grid-cols-[clamp(...)_1fr]` -> a later breakpoint or `ResponsivePanel`),
`MongoPane.svelte:168` (`lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]` -> `xl` or a container query).

- Also affects Redis (2026-12-03): at an 800 px viewport the Redis Data section is 214 px wide (key list 214 px, value panel stacked below it); at 1024x600 the value panel is only 170 px wide next to the fixed 256 px key list (a zset score `3.14159265358979` wraps onto two lines). Shots `.claude/qa/shots/sweep-database-redis-zset-800.png`, `sweep-database-redis-zset-1024x600.png`; on a 3000 px window the content is capped (section 2,086 px) but the value table stretches across ~1,800 px (`sweep-database-redis-zset-3000-ultrawide.png`).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-251.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
