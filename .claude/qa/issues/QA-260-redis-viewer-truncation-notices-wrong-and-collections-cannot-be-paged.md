---
id: QA-260
title: Redis value viewer - a cut cell says "showing first 3 of 3", sets/hashes say "first 200" but are in random order with no way to see the rest, a stream shows "len 0"
status: open
severity: minor
kind: ux
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Inspect a key that is bigger than the viewer's caps (200 elements, 64 KiB per cell, 8 MiB total, 1 MiB per string).
The commit message promises "the budget truncation is visible and honest".

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-260.mjs` (creates six `qa:r260:*` keys in db6, prints the header and the row
   count for each, deletes them).

## Expected

The notice says what was cut (an element, N bytes of a cell, or the tail of the collection); elements beyond the cap are
reachable (Load more / paging / search for a member / field); `len` is right for every type; editing-only controls
say why a collection has no editor.

## Actual

| key (db6)                                     | what the panel says                                         | problem |
| --------------------------------------------- | ----------------------------------------------------------- | ------- |
| list of 3, middle element 100,000 bytes       | `len 3  showing first 3 of 3`                               | the element is cut at 64 KiB (`MAX_CELL`) - the table cell is exactly 65,536 chars - and the notice contradicts itself ("3 of 3"); `truncated` is true but the text only compares counts |
| set of 5000                                   | `len 5000  showing first 200 of 5000`                       | rows are in `SSCAN` order (`m465, m1379, m1266, ...`), not "first" in any sense, and there is no way to see member 201+, page, or look one up; a hash of 5000 is the same |
| list of 500                                   | `showing first 200 of 500`                                  | indices 200-499 unreachable (the list is ordered, so this one is honest but still a dead end) |
| 30 x 1 MiB list (byte budget)                 | `showing first 10 of 30`                                    | the 8 MiB budget cut is not explained; each cell is also cut at 64 KiB without saying so |
| stream with 2 entries                         | `stream  no expiry  len 0  stream values are not supported for viewing` | `len 0` is wrong (XLEN is never asked) and reads as "empty" |
| string of 2 MiB + 5 bytes                     | `showing first 1 MiB of 2097157`                            | unit mismatch (MiB vs bytes) |
| list of 2 with editing enabled                | only a `Delete` button                                      | no text says list/hash/set/zset can only be deleted, not edited, so the missing editor looks like a bug |

(The string case is handled correctly otherwise: read-only with "Truncated value - not editable".)

## Evidence

`.claude/qa/shots/QA-260-before-showing-first-3-of-3-with-a-cut-cell.png`; repro output rows above
(`a cell is exactly 65536 chars (silently cut): true`). Code: `redis.rs::cell`, `get` (`v.truncated = cut || v.len > ...`),
`RedisPane.svelte` (`showing first {v.kind === 'string' ? '1 MiB' : v.items.length} of {v.len}`).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-260.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
