---
id: QA-270
title: Redis Save with the TTL box untouched silently removes an expiry that someone added after the editor loaded, while the dialog says it only runs if the key has not changed
status: verified
severity: minor
kind: bug
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Edit a string key that has no expiry (editor shows "Keep current (no expiry)" and "The key has no expiry; it stays
that way."). Meanwhile an app or a colleague gives the key an expiry with `EXPIRE` (the value is not touched).
This is the gap left by the QA-255 fix: the version token covers type, length and bytes, not the TTL.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-270-redis-save-drops-expiry-added-elsewhere.mjs`. By hand: in db6 of the
   QA container `set qa:r270:k v1`; enable editing on the source, open the key; in a shell
   `redis-cli -n 6 expire qa:r270:k 300`; type a new value, Save, Confirm.

## Expected

The save is refused as changed (the TTL is part of what the editor showed), or the expiry is kept. Not silently dropped.

## Actual

The confirm dialog shows `SET qa:r270:k v2 XX` with "Runs only if the key has not changed since you opened it." The
write succeeds and `TTL qa:r270:k` is -1 afterwards: the 300 s expiry that was set elsewhere is gone, so a key meant to
expire now lives forever. (The reverse, `PERSIST` elsewhere on a key that had an expiry, is fine: KEEPTTL keeps it
persistent.)

Cause (read in `redis.rs` / `RedisPane.svelte`): `keepTtl` is only sent when the key had an expiry at load (a
deliberate choice so Redis < 6 still works), so a key with no expiry at load is saved with a plain `SET .. XX`,
which clears any expiry, and `RedisValue.version` does not include "has an expiry". Fix direction: include the
has-expiry bit (not the seconds, they always change) in the token so a TTL appearing or disappearing is a conflict,
and/or word the confirm sentence honestly.

## Evidence

`.claude/qa/shots/QA-270-before-save-with-hint-key-has-no-expiry-after-someone-set-one.png` (dialog shows plain
`SET ... XX` after the EXPIRE). Repro output:
`after Save: value=v2, TTL=-1s (300 s was set elsewhere)` / `FAIL: an expiry added elsewhere survives a save`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-270-redis-save-drops-expiry-added-elsewhere.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

Root cause: the version token in `load()` (redis.rs) covered type, length and bytes but not whether the key expires, so a save of a key loaded with no expiry (plain `SET .. XX`, no KEEPTTL) passed the compare after someone ran EXPIRE and then cleared the expiry. Fix: `load()` feeds the has-expiry bit (`ttl >= 0`, not the seconds) into the token, so a TTL appearing or disappearing elsewhere is refused as "changed" (Reload prompt) and nothing is written. The WATCH -> re-read -> compare -> MULTI/EXEC flow is unchanged (no EVAL, KEEPTTL still only when the key had an expiry at load, so Redis < 6 still works). Side effect: PERSIST elsewhere is now also a conflict (it was harmless before).
Files (branch fix/qa-269-270-redis-auth-ttl, worktree D:/projects/portal-desktop-qa-redis, uncommitted): src-tauri/portal-core/src/domains/database_explorer/redis.rs.
Checks: `cargo test --lib database_explorer` 88 passed (new: an_expiry_added_or_removed_elsewhere_is_a_conflict, scripted server: countdown seconds keep the token, gaining/losing an expiry changes it, no SET/MULTI/EXEC sent on refusal). The live EXPIRE-then-Save race is not run against a real Redis.
Also covers QA-269: no.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

The shipped script failed at its first step because the edit switch is per database now (the sidebar switch is gone). It is updated to click the pane's "Enable editing for db6" switch and is the canonical `QA-270-redis-save-drops-expiry-added-elsewhere.mjs`. Editor hint: "The key has no expiry; it stays that way." After `EXPIRE k 300` elsewhere, Save v2 sends `SET k v2 XX`; the key keeps value v1 and TTL 298 s, and a toast says "This key changed since you opened it - reload it to see the current value." The expiry is no longer dropped; the save is refused instead. Script prints PASS. Shot: `QA-270-after-save-refused-ttl-kept.png`. Known side effect: a PERSIST done elsewhere now also counts as a conflict.
