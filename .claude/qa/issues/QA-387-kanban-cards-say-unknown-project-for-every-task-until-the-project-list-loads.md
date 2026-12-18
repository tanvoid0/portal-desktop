---
id: QA-387
title: Kanban cards read "Unknown project" on every task for several seconds after the page loads
status: verified
severity: minor
kind: bug
area: tasks
mode: tauri
found: 2026-12-10
---

## Use case

Open the Tasks board and see which project each card belongs to.

## Steps

1. Open `/tasks?view=kanban` (or reload it).
2. Watch a card footer and the left project rail as the page settles.

## Expected

While the project list is loading the footer shows nothing or a neutral skeleton, as QA-168 did for the rail; a task never reads "Unknown project" unless its project is really missing.

## Actual

From the moment the cards appear (about 4.5 s after reload) until the project list arrives (about 11 s), all 45 cards say "Unknown project", including every card that belongs to `portal_desktop`, `clean-portfolio` and so on, and the rail shows only "All projects" and "Archive". Then the real names pop in, leaving only the 3 tasks whose project is gone. Measured per second: `t+4.5s {"Unknown project":45}` ... `t+10.0s {"Unknown project":45}`, `t+11.0s {"named/other":42,"Unknown project":3}`.

A wrong label is worse than none: for several seconds the board tells the user the tasks have no project. QA-168 (verified) fixed this for the rail rows only; the card footer and the "Unknown project" fallback still apply while `projectsQuery` is pending (`taskManager.svelte.ts` `nameOf`, rendered by `KanbanTaskCard.svelte`). The same slow project list is behind QA-385.

Principle: show a loading state, not a wrong value.

## Evidence

`.claude/qa/shots/QA-387-before-cards-say-unknown-project-while-loading.png` (rail empty, every card "Unknown project"; also shows QA-384, the label running into the +).
`.claude/qa/shots/QA-227-after-board-three-columns-1280.png` (same state, taken first by accident).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-387.mjs` (prints the label counts each second after a reload; read-only). How long the wait lasts depends on machine load.

## Fix

taskManager.projectLabel returns no label while projectsQuery is pending, so no "Unknown project" flash. pnpm check clean; not seen live.

## Verification

Verified.

Date: 2026-12-18. Mode: dev:web (Edge headless via Playwright, :1420 / daemon :18421).

Steps
1. Dev DB had 6 QA tasks (existing, not touched). Delayed `**/rpc/get_all_projects` by 9 s (route hit once), cold-loaded /tasks?view=kanban, sampled each second.
2. Cards appear at ~2 s; "Unknown project" count stayed 0 the whole time; project names/rail appear at ~10 s when the list arrives (QA-387-after-delayed-loading.png: cards have no label yet; QA-387-after-delayed-loaded.png: names present).
3. Also 1024x600 with 8 s delay and 1280 with no delay: Unknown project count 0 throughout (QA-387-after-loading-1024.png etc.).
Not tested: a task whose project is really deleted (should read "Unknown project"); no such fixture, and I did not create one.
