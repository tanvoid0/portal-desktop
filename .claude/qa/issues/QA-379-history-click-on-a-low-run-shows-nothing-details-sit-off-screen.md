---
id: QA-379
title: "Actions > History: clicking a run low in the list highlights it but its Run details are thousands of pixels above the view"
status: verified
severity: minor
kind: ux
area: projects/[id] (Actions > History)
mode: tauri
found: 2026-12-10
---

## Use case

Find an older failed run in the project's Actions > History and read its output.

## Steps

1. A project with many runs (History caps at 50): the fixture "QA run details" has 50 after the QA-214..218 probes.
2. Open `/projects/<id>?tab=actions&sub=history`, scroll the "Local run history" list down to about the 25th row and click it.

## Expected

The Run details of that row come into view (scroll to them), or stay in view beside the list (sticky), so the click visibly does something.

## Actual

The row gets the blue selected border, the right column stays empty in the visible part of the page. "Run details" sits at the top of that column, 3367 px above the viewport (1280x800). The list is part of the page flow, the pane is not sticky and nothing scrolls it into view. At 1024 wide the pane is under the list, so the user has to scroll the whole list to find it. Looks like nothing happened.

Principle: feedback after every action; spatial consistency (the thing you picked should appear where you are looking).

## Evidence

`.claude/qa/shots/QA-379-before-history-click-details-off-screen.png`. Probe prints `Run details is OFF SCREEN after the click` with `detailsHeadingTop: -3367`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-379.mjs` (needs a project with 25+ runs; `QA-214-218-runs.mjs` lists the fixture's runs).

## Fix

Details pane is sticky beside the list on lg (ProjectActionsPanel.svelte); below lg it scrolls into view on select. pnpm check clean; not seen live.

## Verification

Verified.

Date 2026-12-18, mode dev:web (headless Edge on http://localhost:1420, dev daemon 18421, backend invoked through the page's own $lib/backend).

Steps
1. Created fixture project "QA run details" (D:/build/qa-fixtures/qa-rundetails) and ran 30 scripts via execute_script (alternating `node build.js` / `node test.js`) so History has 30 rows.
2. Opened /projects/63?tab=actions&sub=history, scrolled "Local run history" to row 26, clicked it. Then clicked row 31 (further down).
3. Repeated at 1280x800, 1024x600 and 900x700. Measured the "Run details" heading rect.

Saw
- 1280x800: Run details heading top = 72px (in view), pane sticky beside the list, shows the clicked row's command, output, Re-run etc. Second click on a lower row updates it, still top 72.
- 1024x600 (lg): same, sticky right column, top 72.
- 900x700 (below lg, stacked): heading top 588 of 700, i.e. scrolled into view on select.
- Before the fix the heading was at -3367px. Shots: QA-379-after-1280.png, QA-379-after-1024.png, QA-379-after-narrow-900.png (+ -second variants).
- Console: two "500 Internal Server Error" resource loads on this page (also on load before any click); not traced, noted in SEEN-batch8.md.
