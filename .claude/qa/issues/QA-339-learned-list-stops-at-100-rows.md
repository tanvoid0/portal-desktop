---
id: QA-339
title: "The Learned list stops at 100 rows, so older items cannot be found or forgotten one by one"
status: verified
severity: major
kind: ux
area: settings/learning
mode: tauri
found: 2026-12-07
---

## Use case

Find an older learned item and forget it.

## Steps

1. Have more than 100 learned items (134 here; every distinct Terminal command is one).
2. Open Settings > Learning > Learned and search for an older command (`exit`).

## Expected

Every stored item can be found and removed with "Forget this".

## Actual

The tab says "Learned (100)" while Stored data says 134; the 34 oldest are not listed, and search and the kind filter say "Nothing matches your search" for them. Only "Forget everything" removes them. Nothing says the list is cut. The Activity tab is likewise "Activity (50)" of 267.

## Evidence

`.claude/qa/shots/QA-339-before-exit-stored-but-search-finds-nothing.png`

Where: `LearningDashboard.svelte` `getAllPatterns(100)` (lines ~60, 85, 109), search runs over that page only.

## Repro

manual - steps above

## Fix

Cause: `LearningDashboard.svelte` asked for `getAllPatterns(100)` / `getRecentEvents(50)` and the tabs
searched and filtered that slice only, so older items never reached search, the kind filter or
"Forget this", and nothing said the list was cut.

Change: the dashboard now loads every stored item (backend `get_all_patterns` already took no limit;
`get_recent_events` now takes `limit: Option<u64>`, `learningService.getRecentEvents()` sends null for
all). Search and the kind filter run over all rows (`list.ts` `filterPatternRows`); the Learned and
Activity lists draw 50 rows at a time with a "Showing 50 of 134" line and a "Show more" button
(`ShowMore.svelte`), and a new search or kind starts again from the first page. The tab labels now
read the true counts.

Files: `src/lib/domains/settings/components/learning/{LearningDashboard,LearningPatternsTab,LearningEventsTab}.svelte`,
new `ShowMore.svelte`, `list.ts`, `list.test.ts`; `src/lib/domains/learning/services/learningService.ts`;
`src-tauri/src/domains/learning/commands.rs`.

Note: the dashboard loads every stored event and reloads them after each "Forget", and `get_recent` reads
the whole table before limiting (`learning_event_repository.rs:44-49`), which is fine only while the
table stays capped (cleanup keeps events to 10,000 / their retention days).
Test: `list.test.ts` (vitest, 134 rows: search and kind find items past row 100 and past the first page).
Gates: `pnpm check`, `pnpm lint` clean; `cargo clippy --all-targets -- -D warnings` clean in `src-tauri`
and `src-tauri/portal-core`. Not driven live: re-check with 100+ items that Learned (N) matches Stored
data, searching `exit` finds the old row, "Forget this" removes it, "Show more" appends, and Activity
shows its full count. No MCP impact (`get_recent_events` / `get_all_patterns` are not in `portal.js`).

## Verification

2026-12-09, mode tauri (dev instance 2, CDP :9223, HEAD f192de15). Script `QA-339-live-learned-list.mjs`.
Instance 2's own DB has 75 learned items, so 94 fixture items (`echo qa336-...` from the QA-336 runs, 170 stored in all) were used to go past 100.
- Settings > Learning > Learned: tab label `Learned (169)` / `Activity (105)` equals the Stored data card (`Things learned 169`, `Activity entries 105`) and equals rpc `get_all_patterns` (169) / `get_recent_events` (105). Before the first forget the tab read 170 and the rpc 170.
- The list draws 50 rows with "Showing 50 of 170" and a "Show 50 more" button; pressing it until it disappeared drew all 170 (rows counted by their `Forget this` buttons), "Showing 170 of 170".
- Search runs over every stored row, not the drawn page: `qa336` found 94 rows ("Showing 50 of 94"), `exit` found its row, `qa337` found its row. The oldest stored item (id 1, `{"category":"Web","language":"JavaScript"}`) is in the list that was expanded.
- "Forget this" on one fixture row (`Forget this: You ran "echo qa337-typed-after" in the Terminal`): toast "Forgotten / Also removed 1 activity entry holding it. Terminal command history is not touched.", the row went, labels moved to `Learned (169)` / `Activity (105)`, rpc confirmed it is gone (170 to 169, events 106 to 105).
- Activity tab: after pressing Show more until gone it said "Showing 105 of 105"; rpc 105.
Result: holds. Only my own fixture row was forgotten through the UI; no real learned item was touched.
Small note, not a bug: for the first seconds after load the tab labels read `Learned (0)` / `Activity (0)` and Stored data says "Loading statistics..." (the machine was at ~90% CPU); they settle on the true counts.
Screenshots: `QA-339-after-learned-list-all-rows.png`, `QA-339-after-learned-list-fully-expanded.png`, `QA-339-after-forget-one-fixture.png`, `QA-339-after-activity-list-all-rows.png`, `QA-339-after-stored-data-vs-learned-count-2.png` (the unsuffixed one was taken while the page still said "Loading settings...").
Recorded on the board from the qa-tester's report of the same day (QA loop 3); the board could not be written from that session group when the test ran.
