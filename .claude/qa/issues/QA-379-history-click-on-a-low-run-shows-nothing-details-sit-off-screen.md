---
id: QA-379
title: "Actions > History: clicking a run low in the list highlights it but its Run details are thousands of pixels above the view"
status: fixed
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

<!-- qa-tester: date, mode, what was rerun, result -->
