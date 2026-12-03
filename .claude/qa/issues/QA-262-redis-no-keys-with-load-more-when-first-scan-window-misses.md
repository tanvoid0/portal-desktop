---
id: QA-262
title: Redis key list says "No keys." (with a Load more button underneath) when the first SCAN window misses, although matching keys exist
status: open
severity: minor
kind: ux
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Find a specific key (or a rare prefix) in a large database: type the name, press Enter.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-262.mjs` (db2 has 1,000,000 `qa:mass:N` keys; the script seeds them if missing).
   By hand: select db2, pattern `qa:mass:777777`, Enter.

## Expected

An honest partial-scan state: "No match in the first 10,000 keys scanned - keep scanning" (or a scan that continues
on its own up to a limit, with progress), and never the empty-state text next to a pagination button.

## Actual

`db_redis_scan` does at most 20 rounds of `SCAN COUNT 500` per call (~10,000 of 1,000,000 keys) and returns `keys: []`
with a non-zero cursor. The UI renders `No keys.` and, right under it, `Load more` (list text: `"No keys. Load more"`).
The key exists (`EXISTS qa:mass:777777` = 1); it showed up after 3 more clicks here, and a walk over RPC with the same
pattern needed 100 calls (2.6 s) - so a rare key needs tens to hundreds of unexplained clicks, with no counter of how
much of the keyspace was covered. A small db behaves correctly (`zzz*` on db0 -> `No keys.`, no button).
The pane also never shows how many keys are loaded or how many exist (the count is only in the sidebar).

## Evidence

`.claude/qa/shots/QA-262-before-no-keys-yet-load-more-and-key-exists.png`,
`.claude/qa/shots/QA-NOKEYS-before-empty-list-with-load-more-on-rare-pattern.png`.
App-side cost of paging is fine (in-page click-to-rendered 69 ms at 500 rows, 197 ms at 8,000 rows), so an auto-continue
with a cap is affordable.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-262.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
