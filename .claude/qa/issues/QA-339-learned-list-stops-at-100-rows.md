---
id: QA-339
title: "The Learned list stops at 100 rows, so older items cannot be found or forgotten one by one"
status: fixed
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

<!-- qa-tester -->
