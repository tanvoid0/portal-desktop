---
id: QA-241
title: Mongo document editor grows to the full height of the document, pushing Save / Delete thousands of pixels below the fold
status: verified
severity: major
kind: ux
area: database/mongo
mode: tauri
found: 2026-12-03
---

## Use case

Open a MongoDB document in the Data tab, edit it and press Save (or Delete). Real documents are
often long: embedded arrays, logs, a base64 blob.

## Steps

1. `node .claude/qa/scripts/mongo-fixture.mjs` (creates `portal_qa_scratch.qa_big`, one document with an 800-item array and a 100 KB string).
2. `/database` -> MongoDB source -> turn on "Enable editing" -> `portal_qa_scratch` -> `qa_big` -> click the document.
3. Look for the Save / Delete buttons.

## Expected

The editor keeps a bounded height (the code asks for `rows={18}`), scrolls inside itself, and
Save / Delete stay in view (or in a sticky action bar).

## Actual

The textarea resizes to fit its content, so `rows={18}` is ignored. Measured in an 800 px high
viewport:

- a 151-line document (148 integer fields): textarea 3,340 px, Save at y = 3,560 px (4.4 screens down);
- the fixture document from `mongo-fixture.mjs` (800-item array + 100 KB string): textarea 113,692 px, Save at y = 113,912 px;
- a 457 KB document (3,000-item array + 300 KB string): textarea **393,576 px**, Save at y = 393,796 px.

A mouse user has to drag the scrollbar a very long way to reach Save; a keyboard user is not
stuck (Tab reaches it) but gets no hint it exists. The Replace confirm dialog itself is fine (its
`<pre>` is capped at 50vh and scrolls, Confirm stays on screen) and the 457 KB document saved and
round-tripped byte for byte.

## Evidence

`.claude/qa/shots/QA-241-before-textarea-grows-with-content.png` (top of the page: the editor
runs off the bottom of the window), plus `sweep-database-mongo-big-document-view.png`.
Repro output: `viewport 800px, textarea height 393576px, Save button at y=393796px`.

Likely cause: the vendored shadcn `Textarea` carries `field-sizing-content`
(`src/lib/components/ui/textarea`); `MongoPane.svelte:188-194` passes only `rows={18}` and
`class="font-mono text-xs"`. Compose on top (do not edit `ui/`): e.g. `class="field-sizing-fixed h-[min(60vh,40rem)] overflow-auto"`.

- Also affects Redis (2026-12-03): a 300,000-byte string key makes the Redis value editor a 140,444 px tall textarea (rows=14, field-sizing-content) with the Save button 140,698 px down; a 1 MiB string would be ~470,000 px. Shot `.claude/qa/shots/QA-241-also-redis-300kb-string-grows-textarea-save-offscreen.png`; `CDP_PORT=9223 node .claude/qa/scripts/redis-also-affects.mjs`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-241.mjs`

## Fix

Root cause (confirmed): the vendored `Textarea` carries `field-sizing-content`, which ignores `rows` and sizes the box to its text.

Fix: both value editors compose over it with `field-sizing-fixed h-[clamp(12rem,calc(100vh-24rem),40rem)] overflow-auto font-mono text-xs` (a fixed height that follows the window - 12rem floor, 40rem cap - and scrolls inside). `cn()` (tailwind-merge 3.7) drops the vendored `field-sizing-content` when `field-sizing-fixed` is passed, checked with `twMerge`; the three utilities were compiled with Tailwind 4.3.3 to confirm the CSS. Nothing under `ui/` edited. `rows` removed (it is meaningless with a fixed height). Also bounded: the Redis "New key" value textarea (same pane) and the Query tab SQL textarea in `src/routes/database/+page.svelte`, which grows with a long query - it now grows up to `max-h-[50vh]` and scrolls. No other textarea exists in the `database` domain (grepped).

Files: `src/lib/domains/database/components/{MongoPane,RedisPane}.svelte`, `src/routes/database/+page.svelte`.

Checks: `pnpm check` 0 errors; `pnpm lint` exit 0 (prettier, eslint, shadcn check). Not measured live (no app run): the 140k-394k px cases should now read as 192-640 px tall; please re-measure with `QA-241.mjs` and `redis-also-affects.mjs` at 800 px wide and at a small window height (below ~500 px the box bottoms out at 12rem and the page scrolls, Save is then one scroll away, not thousands of px).

Other ids: the Redis half of this issue is the same fix. No Cancel button exists in either pane (only Save/Insert/Create and Delete).

## Verification

2026-12-03, mode tauri (dev instance 2 built from the working tree on c16a491, mongod 27017 + QA Redis container).
Result: **verified, gone.** Rerun `CDP_PORT=9223 node .claude/qa/scripts/QA-241.mjs` (rewritten to PASS/FAIL, ALL PASS), plus
`QA-241b-mongo-edit-roundtrip.mjs` and `QA-241c-mongo-new-document-paste.mjs`.

Mongo (scratch db `portal_qa_scratch`: 151-line doc `qa_lines`, 800-item/100 KB doc `qa_big`, 457 KB doc `qa_457k`), editor
height / Save position, measured in the live window:

| viewport  | editor height | Save                                | notes                          |
| --------- | ------------- | ----------------------------------- | ------------------------------ |
| 1280x800  | 416 px        | top 636, on screen                  | scrolls inside the textarea    |
| 800x700   | 316 px        | top 666, on screen                  | editor only 214 px wide (QA-251) |
| 1024x600  | 216 px        | top 436, on screen                  |                                |
| 1100x500  | 192 px (floor)| top 412, on screen                  |                                |
| 3000x1200 | 640 px (cap)  | top 860, on screen                  | 1850 px wide                   |

Same numbers for all three documents (before: 3,340 / 113,692 / 393,576 px). Tab from the editor reaches Save in 1 press.
Dark theme at 1024x600 fine. "New document" textarea with a 400 KB paste: 416 px, Insert on screen.
Redis: `qa:string:big` (300 KB) 416 px @1280x800, 316 @800x700, 216 @1024x600, 192 @1100x500, 640 @3000x1200, Save at top 670 /
998 (one scroll below the fold, the pane stacks under 1024 px) / 538 / 488 / 894; before: 140,444 px. `qa:string:huge` (1.2 MB):
416 px, read-only, no Save, Delete offered. "New key" textarea with a 400 KB paste: 416 px, Create at y=682. Query-tab SQL
textarea with a 4,000-line (47 KB) paste: capped at 400 px (= 50vh), Run at y=576. Mongo edit + Save persisted, New document
inserted and deleted (no regression from the textarea change).
Shots: `QA-241-after-mongo-457kb-document-1280x800.png`, `...-1024x600.png`, `...-dark-1024x600.png`,
`QA-241-after-mongo-151-line-document-800x700.png`, `QA-241-after-redis-300kb-string-1280x800.png`, `...-1024x600.png`,
`QA-241-after-redis-1mb-string-refused-delete-offered.png`, `QA-241-after-redis-new-key-400kb-paste.png`,
`QA-241-after-query-tab-sql-4000-line-paste.png`, `QA-241-after-mongo-new-document-400kb-paste.png`.
Not a regression, noted: Playwright `fill()` of a 4,000-line text takes > 30 s in any textarea (quadratic; same on the fixed-height
New key box), so the script pastes through the DOM.
