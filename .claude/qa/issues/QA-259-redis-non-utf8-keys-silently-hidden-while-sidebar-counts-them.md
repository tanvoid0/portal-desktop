---
id: QA-259
title: Redis keys whose name is not valid UTF-8 are silently dropped from the key list while the sidebar count still includes them
status: open
severity: minor
kind: bug
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Browse a keyspace written by other tools (hashed or serialized key names are common: msgpack/protobuf prefixes,
Latin-1 names). The owner expects to see every key, or to be told some were not shown.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-259.mjs` (db7: two ordinary keys and one named `\xff\xfer259`).
2. Compare the sidebar count for db7 with the rows in the key list.

## Expected

All keys listed (escaped, e.g. `\xff\xfer259`), or an explicit "1 key with a non-UTF-8 name is not shown" note.

## Actual

Sidebar `db7 3`, key list 2 rows, no notice (repro: `server dbsize 3 | sidebar count 3 | key rows listed 2 |
any notice about hidden keys: false` -> `BUG`). In the 28-key scratch db4 the same happened: 27 rows for 28 keys.
Cause: `redis.rs::scan` does `filter_map(|k| String::from_utf8(k).ok())` (the code carries a `ponytail` comment about it).
Consequence beyond display: such a key can never be opened, edited or deleted from Portal, and "No keys." can be shown for
a db whose count is non-zero.

## Evidence

`.claude/qa/shots/QA-259-before-sidebar-counts-3-keys-pane-lists-2.png`; repro output above.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-259.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
