---
id: QA-251
title: At 800-1024 px wide the Database page leaves only ~215-440 px for the Mongo pane (editor ~200 px at the minimum window)
status: verified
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

Root cause: the page grid went two-column at the viewport `md` breakpoint and the Mongo pane split at `lg`, but the
app's own sidebar already takes ~250px, so viewport breakpoints over-promised space: the pane was 214px at 800px.

Mongo side (`src/routes/database/+page.svelte`, `MongoPane.svelte`): both now stack on container-query breakpoints
(`@container` on the page root and on the pane root, `@2xl` thresholds) instead of viewport ones. Measured editor widths:
496px at 800x640, 448px at 1024x600, 468px at 1280x800 (was 214 / 202 / 442). Content stays capped and centred at 3000px.

Redis half (`RedisPane.svelte`): key list and value stack below 42rem of the pane's own width (container query), the value
panel is capped at `max-w-5xl` so a zset table no longer stretches across an ultrawide window.

Not run live: the Redis layout at 800px and 1024x600 (no Redis server).
Checks: `pnpm check` 0 errors 0 warnings.

## Verification

Written into this file by the lead from the batch-4 session notes (that session could not edit `.claude/` and could not commit; the lead committed its work).

date: 2026-12-15
mode: browser on http://localhost:1420, viewport set with Playwright (the app sidebar takes the same ~250 px as in the window). Not the desktop window.
verdict: VERIFIED (Mongo pane and page grid)

#### Rerun: `portal_qa_scratch.qa_docs`, a document open, widths in px

| viewport | theme | aside | section | filter | list | editor | layout |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 800x640 | light, dark | 496 | 496 | 412 | 496 | 496 | everything stacked (sources above pane, list above editor) |
| 1024x600 | light, dark | 256 | 448 | 364 | 448 | 448 | sources beside pane, list stacked above editor |
| 1280x800 | light, dark | 256 | 704 | 620 | 224 | 468 | list beside editor |
| 3000x900 | light, dark | 384 | 2086 | 2002 | 224 | 1850 | content capped, centred |

Matches the coder's 496 at 800 and 448 at 1024x600 (was 214 and 202). Title "Database Explorer" not truncated at 800 (the description is ellipsised, fine); "N documents", "Enable editing" and New document no longer wrap oddly; no horizontal scroll at any size; same numbers in dark.

Shots: QA-251-after-pane-{narrow-800x640,min-1024x600,default-1280x800,ultrawide-3000}-{light,dark}.png.

#### Not verified / caveats
- Redis half of the issue (800 px key list, 170 px value panel, ultrawide value table): no Redis source on this instance.
- Nit: the filter placeholder "Filter, e.g. {"status": "active"} - Enter to apply" is still clipped at 1024x600 (364 px field shows "... - Enter t"). The input now has its own aria-label so nothing is lost for assistive tech; only the sighted hint is cut. Polish, not worth reopening.
