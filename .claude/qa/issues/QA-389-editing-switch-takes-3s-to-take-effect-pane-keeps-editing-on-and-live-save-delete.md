---
id: QA-389
title: After flipping "Enable editing for database ..." the pane keeps the "Editing on" badge and live Save / Delete for ~3 s (the switch is disabled until the whole source list refetches)
status: verified
severity: minor
kind: ux
area: database/mongo
mode: tauri
found: 2026-12-10
---

## Use case

Switch editing off (or on) for a MongoDB database and see the pane follow at once - the switch is the safety control
of the editor.

## Steps

1. `CDP_PORT=9223 node .claude/qa/scripts/QA-389.mjs` (opens `portal_qa_scratch.qa_stale`, opens its document,
   clicks the switch, polls the pane). By hand: open a collection with editing on, open a document, flip the switch off,
   watch the badge and the buttons.

## Expected

The pane reflects the change immediately (optimistic state) or at least shows that it is working; Save / Delete are
not offered while the switch already reads "off".

## Actual

The backend flips at once (`db_mongo_delete` refused with "editing is disabled for database ... - enable it first" right
after), but the pane waits: for ~2.8-3.3 s the switch is dimmed and disabled showing "off", the badge still says
"Editing on", the editor is still editable and Save / Delete are visible. Then everything flips together. Polling
output: `+0.3s checked=false disabled=true badge=1 save=1`, `+3.2s checked=false disabled=false badge=0 save=0`.
Cause (by reading the code): `EditScopeSwitch.svelte` `onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.database.sources })` returns the
refetch promise, so the mutation stays pending (the switch stays `disabled`) until `db_list_sources` answers, and
`MongoPane` derives `editable` from that refetched source (`scopes`). `db_list_sources` alone takes 2.9-4.5 s
here. I did not click Save inside the window; the backend gate would refuse it.

## Evidence

`.claude/qa/shots/QA-389-before-switch-off-pane-still-says-editing-on.png` (0.6 s after the click: switch dim and off,
"Editing on" badge, Save / Delete present), `QA-389-after-switch-off-settled-3s-later.png` (after, for comparison; the
older `QA-389-before-editing-switch-off-stuck-looking.png` is also the settled state). Related: QA-253 verification
shot `QA-253-after-editing-switched-off-with-dirty-draft.png` (taken inside the window).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-389.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

Verified.

Date: 2026-12-19
Mode: dev:web against the real dev daemon and the real local mongod, collection portal_qa_scratch.qa_b10a_stale (mine, emptied after). Script: scratchpad v389.mjs.

Steps
1. Opened a document in the collection: switch on, "Editing on" badge, Save and Delete present (QA-389-before-switch.png).
2. Clicked the switch off and polled every 100 ms: at the first change (+644 ms, includes the toggle rpc) switch off and enabled, badge gone, Save and Delete gone; no intermediate "off but still editable" state, switch never disabled (QA-389-after-switch-off.png). Before the fix this took 3 s (db_list_sources alone took 2.1 s here).
3. Clicked it back on: +71 ms all back (badge, Save, Delete) (QA-389-after-switch-on.png). Backend editableScopes after: ["portal_qa_scratch"] (restored to the starting state).

Not covered
- Did not test the background refetch failing (the optimistic state is not rolled back if db_list_sources errors); not tried a failing set_editable call.
