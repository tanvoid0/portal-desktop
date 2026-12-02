---
id: QA-261
title: Redis collection cells are rendered in full - a hash of 120 x 60 KB fields makes the page 2.76 million px tall (row 2 starts 23,000 px below row 1)
status: open
severity: minor
kind: perf
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Open a hash, list or set whose values are big (JSON blobs, serialized sessions: tens of KB each are normal). The commit's
caps are 64 KiB per cell and 8 MiB per read.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-261.mjs` (db6, `qa:r261:hash`: 120 fields x 60,000 bytes = 7.2 MB, under the
   8 MiB budget so nothing is cut).
2. Scroll the value panel.

## Expected

Cells are clamped to a few lines with "show more", or the table scrolls inside a bounded area; opening the key stays
instant and the panel stays usable.

## Actual

Every cell is a `<Table.Cell class="... break-all whitespace-pre-wrap">` with the full text. The panel renders 7,201,471
characters in 120 rows, the main scroller becomes 2,760,668 px tall, and the first row alone is 23,003 px. It took ~2 s to
render here (a 120-row hash; a 200-row hash of 64 KiB cells is the cap), and the sticky `Delete` button and the TTL box are
millions of pixels away. Scrolling is the only way to reach field 100.
(For comparison the 1 MiB string case is bounded because it sits in a textarea - but see QA-241 for how that grows.)

## Evidence

`.claude/qa/shots/QA-261-before-60kb-cells-render-as-endless-wall.png`,
`.claude/qa/shots/QA-BIGCELLS-before-120-rows-of-60kb-render-as-endless-wall.png`; repro prints
`{"rows":120,"chars":7201471,"tallestScroller":2760668,"firstRowHeight":23003}`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-261.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
