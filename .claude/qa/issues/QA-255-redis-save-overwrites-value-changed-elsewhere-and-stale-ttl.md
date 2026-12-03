---
id: QA-255
title: Redis Save silently overwrites a value changed elsewhere since the editor loaded, and re-arms the TTL from the stale number
status: verified
severity: major
kind: bug
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Edit a string key in the Redis pane (the owner is typically looking at a live cache/session key that an app is also
writing). The commit message promises the write is safe because it is `SET ... XX` and the value query has `staleTime: 0`.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-255.mjs` (needs the QA container). By hand: enable editing on the Redis
   source, open `qa:r255:stale` (value `original value`), then in another shell
   `docker exec portal-qa-redis redis-cli -n 6 set qa:r255:stale "NEWER value written by someone else"`,
   type a new value in the editor, Save, Confirm.
2. Second half: open a key with `EX 600`, wait ~6 s, change the value, Save, Confirm.

## Expected

A save made on a stale view is refused (or at least warned about): "this key changed since you opened it", with a
reload option. The TTL box should not extend a key's life by however long the editor was open.

## Actual

1. The server ends up holding `my edit, made on a stale view`; the external value is gone. The confirm dialog only
   shows `SET qa:r255:stale "my edit, made on a stale view" XX` - nothing says the key changed (MONITOR:
   `TYPE`, then `SET key value XX`). `XX` only guards "key still exists" and `RedisDriver::write` only re-checks `TYPE`;
   `staleTime: 0` only refetches on remount, and `refetchOnWindowFocus: false` is set explicitly, so an open editor
   never learns about the change. There is no compare-and-set of the old value (no `WATCH`/`GET`/`MULTI` round,
   no `IFEQ`).
2. The TTL box is prefilled with the remaining seconds at load time (589) and Save sends `EX 589` (preview
   `SET qa:r255:ttl "v2" XX EX 589`), so 7 s later the key has 588 s instead of 582 s. Left open for a minute, a key that
   was about to expire is renewed. The hint "TTL counts from Save" covers the box, not the fact that an untouched
   box rewrites the TTL.

Same cause for Delete: it deletes whatever is there now, not the key version that was on screen (not exercised
separately).

## Evidence

`.claude/qa/shots/QA-255-before-confirm-gives-no-hint-value-changed.png` (also
`QA-STALE-before-confirm-overwrites-newer-value.png` on `qa:string:plain`). Repro output:
`BUG: the newer external value was silently overwritten` and
`TTL box showed 589s at load; 7s later the key really had 582s; after Save the key has 588s`.
Code: `RedisPane.svelte` `save()` / `proceed()`, `redis.rs` `RedisDriver::write` ("ponytail: TOCTOU between this check and
the SET").

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-255.mjs`

## Fix

Root cause (confirmed): `RedisDriver::write` only re-checked `TYPE` (documented TOCTOU) and `SET .. XX` only guards "key exists"; the editor never learned of outside changes, and the TTL box was prefilled with the load-time remaining seconds, so every save sent `EX <stale n>`.

Fix (compare-and-set, no EVAL/Lua):
- Read returns `RedisValue.version`, an opaque token: SHA-256 (first 16 bytes, hex) over the type, the length and the raw bytes read (string: the whole value when it fits in 1 MiB, else length + prefix; collections: type + length + rows read, order-independent for hash/set; stream/ReJSON: type only). Documented in the module doc of `redis.rs`. Only the token crosses IPC; the 1 MiB value is never sent back to be compared.
- An edit (`SET .. XX`) or delete now runs `WATCH key` -> `load()` (the same bounded read, so the same hash) -> compare -> `MULTI <command> EXEC` on one connection. Token mismatch, a nil `EXEC` (changed after the compare) -> "This key changed since you opened it - reload it to see the current value."; key gone (or `DEL` reply 0) -> "This key no longer exists - it was deleted or expired since you opened it."; no token -> refused. Create stays `SET .. NX` (its own guard).
- Truncated reads: the UI already hid Save for them, but the backend did not refuse. It now does: an edit over a value larger than 1 MiB (or binary, or non-string) is refused server-side ("only deleted"); deleting such a key is still allowed (its token covers length + prefix).
- TTL: `RedisWrite::Set` gained `keepTtl` (default false) and `version`; `args()` (the one builder shared by preview and execution) emits `KEEPTTL` when the TTL box is untouched AND the key had an expiry when it was loaded (`ttl >= 0`), `EX n` only when the user typed a number, nothing when they ticked "Remove expiry" (the key loses its expiry); contradictory combos (`keepTtl` + `ttl`, or + create) are errors. A key that had no expiry at load sends `keepTtl: false`, i.e. a plain `SET key value XX` (no KEEPTTL, so it also works on Redis < 6, and the preview shows exactly that command). The box is no longer prefilled; placeholder says "Keep current (589s left at load)" / "Keep current (no expiry)", the hint under it says what will happen ("Keeps the current TTL (KEEPTTL)." / "Sets the TTL to N s, counted from Save." / "Removes the key's expiry."), and the confirm dialog says what the guard actually covers, per case: the whole value when it was read in full ("Runs only if the key has not changed since you opened it."), only the part shown when the value was cut short (a string over 1 MiB: "Checks only the first 1 MiB"; a collection over the row cap: "Checks only the part shown (N of M entries)"; either way a change past that point is not detected), and the type alone for a stream / ReJSON key. A Redis < 6 server asked for KEEPTTL (key had an expiry, TTL box untouched) gets a readable error ("... does not support KEEPTTL ...") instead of the raw `ERR syntax error`, whether the server refuses at queue time or inside `EXEC`.
- Pane: a conflict toast + an inline destructive alert with a "Reload key" button that keeps the draft until the user chooses (reload replaces the draft with the current value). The key list and db counts are refreshed. A vanished key on DELETE clears the selection (nothing left to show). A vanished key on EDIT keeps the draft (it may be a long value the user typed): the alert says the key is gone and offers "Create as new key" (opens the new-key form with that key name and the draft kept; Create is `SET .. NX`, so it cannot overwrite something that reappeared) next to "Reload key". `isRedisConflict` / `isRedisVanished` in `databaseApi.ts` match the two phrases (pinned by a Rust test, same convention as "Vault is locked").
- Delete is guarded the same way (changed or vanished key refused, different messages).
- Writes remain string-only (Set); Del still applies to any key type.

Files: `src-tauri/portal-core/src/domains/database_explorer/{redis,types}.rs`, `src-tauri/src/domains/database_explorer/commands.rs` (also logs failed Redis calls), `src/lib/domains/database/{components/RedisPane.svelte,api/databaseApi.ts,generated/Redis{Value,Write}.ts}`.

Checks: new unit tests for the builder (KEEPTTL / EX / none / refused combos), token, compare step, wire shape, plus tests that run the real driver against a scripted RESP socket server in-process: matching token -> exactly `WATCH, TYPE, TTL, STRLEN, GETRANGE, MULTI, SET k new XX KEEPTTL, EXEC`; stale token -> refused with no MULTI/SET sent; nil `EXEC` -> conflict; vanished key; `DEL` reply 0. Added after review (also over the scripted socket): `SET .. XX` answering nil INSIDE `EXEC` (`*1 $-1`) -> VANISHED; KEEPTTL on Redis < 6 refused at queue time and inside `EXEC` (`*1 -ERR syntax error`) -> readable error; a string > 1 MiB -> delete allowed, edit refused, nothing sent after the read; hash / set tokens THROUGH `load` (the fake server now answers HSCAN / SSCAN): reordered rows -> same token, a changed row -> different token (replaces the old `version_token_is_stable_and_unambiguous`, which re-implemented the hashing locally); untouched-TTL on a key with no expiry -> plain `SET k v XX`. `cargo test --lib database_explorer` 77 passed / 3 ignored; clippy (portal-core all-targets, no warnings in database_explorer), `cargo check` (src-tauri), `pnpm check` 0 errors, `pnpm lint` exit 0. Not exercised without a live Redis: the real server's reply to `EXEC` after a concurrent write (the scripted server replies the documented nil), and a Redis < 6. Please rerun `QA-255.mjs` (the tester's scripts that call `db_redis_write` directly now need `version` for edit/delete and may send `keepTtl`).

Behaviour changes to know about (no code change planned):
- (a) Edits and deletes now run inside `WATCH` / `MULTI` / `EXEC`. An ACL user without the `@transaction` category (or a proxy with no MULTI, e.g. twemproxy) that could edit or delete before now gets a visible NOPERM / error from the write instead of a silent success. Create (`SET .. NX`) does not use MULTI and is unaffected.
- (b) The hash / set version token covers the rows read (at most `ROW_CAP` = 200 rows), collected with HSCAN / SSCAN, sorted and de-duplicated. For a collection of at most 200 rows that is the whole key, and a different SCAN order or a repeated row does not change the token. For one with more than 200 entries only the first 200 rows in SCAN order are covered; while the server is mid-rehash of such a table SCAN order and repeats can differ between two reads (repeats also count towards the cap), so the two reads may cover different subsets and Delete of an UNCHANGED key may report "changed" in that window. It fails safe (nothing is deleted); Reload key fixes it. A change to a row beyond the first 200 is not detected for such collections (the delete confirm says the check covers only the part shown).

Other ids: also removes the stale-TTL half of the "TTL counts from Save" confusion; none other.

## Verification

2026-12-03, mode tauri (dev instance 2 built from the working tree on c16a491; Redis 7.4 in the QA container; MONITOR on its own
connection). Result: **verified, both halves gone.** One new, smaller gap found next to it: QA-270 (TTL added elsewhere is not
part of the token). Rerun `CDP_PORT=9223 node .claude/qa/scripts/QA-255.mjs` (rewritten to PASS/FAIL): ALL PASS, plus
`QA-255b.mjs` (extra poking), `QA-255c-db0-seeded-keys.mjs`, `QA-255d-double-click-delete-and-create.mjs`, `QA-255h.mjs`.

(a) Stale value: opened `qa:r255:stale`, changed it with `redis-cli`, edited + Save + Confirm -> REFUSED. Server still holds the
external value. Inline destructive alert "This key changed since you opened it - reload it to see the current value." with a
"Reload key" button, draft kept in the textarea, key list refreshed (a key created meanwhile appeared). Reload key replaces the draft
with the current value; edit + Save then works. Shot `QA-255-after-stale-save-refused-reload-offered.png`.
(b) Key deleted while open: Save -> alert "This key no longer exists - ..." + "Create as new key", draft kept; the button opens the New key
form with the key name and draft; Create previews `SET qa:r255:gone "draft that must survive" NX` and recreates it. Delete of a vanished
key clears the selection ("Select a key."), no MULTI sent. Shot `QA-255-after-vanished-key-draft-kept-create-as-new.png`.
(c) TTL, TTL box untouched (db6 keys with EX 600, waited 7 s each; and the seeded db0 `qa:string:ttl`, which had 562 s left):
- key with expiry -> preview `SET qa:r255:ttl v2-ttl XX KEEPTTL`, TTL before 563 s, after 561 s (not re-armed); seeded
  `qa:string:ttl` 562 s -> 554 s. Placeholder read "Keep current (571s left at load)". Shot `QA-255-after-ttl-untouched-keepttl-preview.png`.
- typed 120 -> `SET ... XX EX 120`, TTL 551 s -> 119 s. "Remove expiry" ticked -> plain `SET ... XX`, TTL 540 s -> -1.
- key with no expiry (`qa:r255:nottl`, and seeded `qa:string:plain`) -> plain `SET k v XX`, TTL stays -1, no KEEPTTL.
- The text in the confirm dialog equals what MONITOR saw, every case. Full sequence for a successful edit (the reads after EXEC are the
  pane's refetch): `WATCH k ; TYPE k ; TTL k ; STRLEN k ; GETRANGE k 0 1048575 ; MULTI ; SET k v XX KEEPTTL ; EXEC ; TYPE ; TTL ; STRLEN ; GETRANGE`.
  Refused (stale) save: `WATCH ; TYPE ; TTL ; STRLEN ; GETRANGE` and nothing else (no MULTI). Delete of a hash:
  `WATCH ; TYPE ; TTL ; HLEN ; HSCAN k 0 COUNT 10 ; MULTI ; DEL k ; EXEC`. Create: a single `SET k v NX`, no MULTI.
(d) Delete of a changed hash: refused ("changed since you opened it" alert), key still there; unchanged hash: deleted. Confirm sentences are honest:
small hash/string "Runs only if the key has not changed since you opened it."; 300-entry list "Checks only the part shown (200 of 300 entries):
changes elsewhere in this key are not detected."; `qa:r255:huge` (1.2 MB) "Checks only the first 1 MiB: changes after that are not
detected." (the delete ran); stream key "Checks only the key type: ...". A change at list row 10 (shown) refuses the delete; a change at row
250 (not covered) is, as the sentence says, not detected. Shot `QA-255-after-delete-confirm-part-shown-sentence.png`.
(e) Double-click Confirm: exactly one write each for Save (one SET, one MULTI, one EXEC), Delete (one DEL) and Create (one SET NX).
(f) Backend, over RPC `db_redis_write` on instance 2: no version -> "This edit has no version of the key it was based on"; forged token ->
"changed since you opened it", value unchanged; `qa:r255:huge` with its REAL token -> "larger than 1 MiB - can't be edited here, only deleted",
value untouched; binary value with its real token -> "This value is binary"; `keepTtl` + `ttl` -> refused; editing toggled off -> "editing is
disabled for this source" for both set and del; control: the correct token succeeds. UI: huge and binary values have no Save button.
(g) New key `SET k v NX` works; NX on an existing key is refused ("key already exists"), value unchanged.
(h) ACL user `qanotx` (`+@all -@transaction`): Save is refused and visible: toast "Set key . db 6 failed / Error: The Redis user is not allowed
to run this command: User qanotx has no permissions to run the 'watch' command" (Delete likewise); the value is untouched; nothing inline
in the pane, no hint that Save needs WATCH/MULTI; the "Error: " prefix is the QA-242 `String(e)` copy nit; two such toasts sit over the New key
button (QA-243). Create (`SET NX`) still works for that user. Shot `QA-255-after-acl-user-without-transaction-edit-refused.png`.
Real server, concurrent writer: with `redis-cli -r 400000 -i 0 SET k same` running, 40 guarded writes carrying a still-valid token were all
answered "changed since you opened it" and MONITOR showed MULTI+EXEC for each (the compare passed, EXEC returned nil) - the EXEC-nil path works
against a real server. Other checks: two consecutive saves without reloading work (token refreshed); string->hash behind the editor is refused;
unicode value / key name with spaces and a check mark round-trip and the preview quotes them; PERSIST elsewhere + KEEPTTL stays persistent.
Not checked: Redis < 6 (KEEPTTL error wording), a real mid-rehash SCAN order change on a > 200-entry hash, screen reader.
New: QA-270 (an expiry added elsewhere is silently removed by an untouched-box Save; the dialog still says "Runs only if the key has not changed").
