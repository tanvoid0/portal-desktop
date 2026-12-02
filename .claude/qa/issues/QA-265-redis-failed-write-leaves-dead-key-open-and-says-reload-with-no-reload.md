---
id: QA-265
title: After a Redis write fails because the key vanished or changed, the panel keeps showing the dead key with a live editor, the toast says "reload" but nothing reloads, and a newly created key is not opened
status: open
severity: minor
kind: ux
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

A key expires or is deleted/re-typed by another client while it is open (sessions and cache keys do this constantly),
and the owner presses Save or Delete.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-265.mjs` (db9, `qa:r265:px` with `PX 12000`; opened, left for 13 s, then edited and saved).
2. Variants checked by hand/earlier probes: key deleted externally then Save; key replaced by a list then Save.

## Expected

The refusal (already correct and readable) also updates the screen: the panel reloads the key (shows "not found" or the
new type), the row leaves the list, or at minimum a Reload button is offered next to the message.

## Actual

- The backend refuses safely: `key no longer exists - reload` (expired/deleted), `key is no longer a string - reload`
  (re-typed: `qa:u:type` became a list), nothing is written. Good.
- But the panel still shows `string | 4s | len 1 | Save | Delete` for a key that expired 13 s ago (the TTL is a static number,
  not refreshed), the textarea is still live, the dead key's row is still in the list, and the page has no Reload/Refresh
  control (0 buttons match), so "reload" is undefined for a mouse user (see also QA-264). Each failed attempt adds another
  never-dismissing error toast (QA-243): three attempts left three stacked toasts.
- Create: after `New key` -> Create the form closes to `Select a key.`; the new key is in the list but is not opened, so
  the owner cannot see what was just written without a second click (the code sets `selected = null` after create).

## Evidence

`.claude/qa/shots/QA-265-before-dead-key-still-shown-after-failed-save-says-reload.png` (and `-2`), repro output:
`panel after the failed Save still shows the dead key, editor live: string | 4s | len 1 | Save | Delete ...`,
`reload/refresh controls anywhere in the pane: 0`,
`after Create the right panel says: "Select a key."`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-265.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
