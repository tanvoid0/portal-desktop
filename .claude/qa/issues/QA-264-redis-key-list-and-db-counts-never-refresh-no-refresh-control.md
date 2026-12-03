---
id: QA-264
title: The Redis key list and the sidebar db counts never refresh - no Refresh control, 5-minute cache, a key added elsewhere stays invisible
status: open
severity: minor
kind: ux
area: database/redis
mode: tauri
found: 2026-12-03
---

(Board ids 263 and 267 are skipped: legacy GitHub-issue scripts `QA-263.mjs` / `QA-267.mjs` already use those names.)

## Use case

Look at a live keyspace, do something in the app under test, look again. Keys appear and expire all the time.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-264.mjs` (db8: one key, then a second one is added with `redis-cli`).

## Expected

A Refresh button on the pane (and/or re-running the same pattern with Enter re-scans); counts in the sidebar follow.

## Actual

After `SET qa:r264:added-later` (server size 2) the pane keeps listing 1 key and the sidebar keeps `db8 1`, whether the owner
presses Enter on the same pattern, switches to db9 and back, or refocuses the window. The pane toolbar has only `New key`
(no Refresh/Reload control). Only a different pattern (new query key) or a full page reload shows it. Cause: the app-wide
`staleTime: 5 min` (`queryClient.ts`) applies to `redisKeys` and `redisDatabases`; only `redisValue` sets `staleTime: 0`.
Edits made in Portal do invalidate both (verified: delete 15 -> 14, create 14 -> 15), so only changes made elsewhere are
affected - which is the point of looking at a live cache. Mid-scan changes themselves are fine (db1, 1,500 keys:
100 seen + 100 unseen deleted and 100 added between two Load more clicks gave no duplicates and no missing key; deleted
rows already on screen stay until a re-scan).

## Evidence

`.claude/qa/shots/QA-264-before-key-added-externally-not-shown-no-refresh.png`; repro output (`Enter on the same pattern  ->
["qa:r264:first"] sidebar 1` for all three attempts).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-264.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
