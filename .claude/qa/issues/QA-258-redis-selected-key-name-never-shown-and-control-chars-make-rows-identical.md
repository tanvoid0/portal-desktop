---
id: QA-258
title: The Redis pane never shows which key is open, and keys that differ only by invisible characters (or by a cut-off tail) look identical
status: fixed
severity: minor
kind: ux
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Browse a keyspace, open a key, read or edit it. Real keyspaces contain long names (`session:<uuid>:<uuid>:...`) and,
now and then, names with odd characters. The owner must be able to tell which key they are about to Save or Delete.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-258.mjs` (creates, in db6: `qa:r258:k`, the same name plus a zero-width
   space, the same name plus `\n` + RTL override, and a 4000-character key; deletes them at the end).
2. By hand: open any key and look for its name outside the left-hand list.

## Expected

The right-hand panel header shows the full, escaped key name (like the confirm dialog already does: `\n`, `\u{202e}`),
with a copy affordance; truncated rows have a tooltip; rows whose names contain invisible characters are visibly different.

## Actual

- The panel shows only `<type>  <ttl>  len N`. The name of the open key appears nowhere (only the highlighted row
  says it, and only if the row is on screen in a list that scrolls independently).
- Rows are plain `<span class="truncate">{k}</span>` with no `title`: the 4000-char key is cut at ~30 characters, so
  two keys sharing a long prefix cannot be told apart or read.
- A newline renders as a space, a zero-width space and U+202E render as nothing (U+202E also flips the rest of the row):
  `qa:r258:k`, `qa:r258:k<ZWSP>` and `qa:r258:k<LF><RLO>` show as three identical `qa:r258:k` rows
  (repro prints `rows that look identical on screen: YES`). Clicking each opens a different value
  (`value of the plain key` / `...zero-width space` / `...newline and an RTL override`) with Save and Delete live, and
  nothing on screen says which one it is. The confirm dialog does escape these characters, so the information exists
  but only after Save/Delete has been clicked.

- The pane also does not say which source and database it belongs to (no heading; with three Redis sources and sixteen
  `dbN` rows each, the highlighted sidebar row may be scrolled out of view). The confirm dialog says `Set key · db 6` but
  never names the server, so Save/Delete on the wrong server's db6 cannot be ruled out from the dialog either.

## Evidence

`.claude/qa/shots/QA-258-before-identical-rows-and-no-key-name-in-panel.png`,
`.claude/qa/shots/QA-KEYNAME-before-duplicate-looking-qa-k-rows-no-name-in-panel.png`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-258.mjs`

## Fix

Root cause: `RedisPane.svelte` printed only `<type> <ttl> len N` in the value header, rows were `<span class="truncate">{k}</span>`
with no `title`, and control / zero-width / bidi characters rendered as nothing, so differently named keys looked identical.

Changes (`RedisPane.svelte`, new `utils/redisPane.ts` + `redisPane.test.ts`, `redis.rs`):
- The value panel header shows the full escaped key name with a Copy button (shared `copyText`; copies the raw name).
- Rows have a `title`; rows with hidden characters show them escaped, in amber.
- Escaping covers control characters (real controls as `\u{a}`, `\u{d}`, `\u{9}` so a real newline differs from a
  backslash + n), zero-width and bidi characters, variation selectors, U+034F, U+3164, U+FFA0, U+061C, U+2060-2064,
  U+00A0, and runs of spaces / leading / trailing spaces (`\u{20}`). Side effect: emoji with U+FE0F or a joiner show escaped.
- The pane heading names the source, host:port and `dbN`; the confirm dialog (`command_text` in `redis.rs`, which uses the
  same hidden-character set) now says which server it runs on.

Checks: `cargo test` (redis module) 46 passed; `cargo clippy --all-targets -- -D warnings` clean; vitest redisPane 10 passed;
`pnpm check` 0 errors 0 warnings. A `reviewer` pass found two label ambiguities (newline vs backslash-n, space runs) and
nits, all fixed. Not run: a real Redis server with the `qa:r258:*` keys, the layout at 800px and 1024x600, `QA-258.mjs`.

## Verification

Written into this file by the lead from the batch-4 session notes (that session could not edit `.claude/` and could not commit; the lead committed its work).

Mode: none. No Redis server exists on this machine; no fake one was made. The qa-tester was not asked to verify this issue.

Evidence instead:
- vitest `redisPane` 10 passed: the key-name escaping helper (control characters as `\u{a}`/`\u{d}`/`\u{9}`, zero-width, bidi
  overrides, variation selectors, space runs, backslash vs newline are different) and `parseTtl`.
- Rust: `command_text` in `redis.rs` escapes the same hidden-character set (46 redis tests pass, clippy clean).
- A `reviewer` pass found two ambiguities (real newline vs backslash-n label; space runs collapsing in rows) and nits; all fixed.
- `pnpm check` 0 errors 0 warnings; eslint, prettier and the shadcn check pass.

To close it, run `QA-258.mjs` against a Redis server: three `qa:r258:*` keys must look different in the list and name themselves in the
value panel header, the 4000-character key must have a tooltip, Copy must copy the raw name, and the pane heading must name the
source, host:port and db. Also look at the pane at 800px and 1024x600 (container query stacking at 42rem).
