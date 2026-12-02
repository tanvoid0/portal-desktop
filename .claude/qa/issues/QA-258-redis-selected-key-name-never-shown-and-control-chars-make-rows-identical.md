---
id: QA-258
title: The Redis pane never shows which key is open, and keys that differ only by invisible characters (or by a cut-off tail) look identical
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
