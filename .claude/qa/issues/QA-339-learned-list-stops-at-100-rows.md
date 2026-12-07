---
id: QA-339
title: "The Learned list stops at 100 rows, so older items cannot be found or forgotten one by one"
status: open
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

<!-- coder -->

## Verification

<!-- qa-tester -->
