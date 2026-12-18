---
id: QA-383
title: "Overview at 1024 wide: a failed Test row (Failed + View output + Run + Edit) squeezes its label into a five-line column"
status: fixed
severity: polish
kind: ux
area: projects/[id] (Overview)
mode: tauri
found: 2026-12-10
---

## Use case

Read the Test row of "How to run this" after a failed run, in a narrow window.

## Steps

1. Window 1024x600. Overview of the fixture "QA run details", Test > Run, let it fail (QA-214 state).
2. Look at the Test row.

## Expected

The label "Test — checks that the code still works" stays readable; the badge and buttons wrap to a second line, or the help text drops, as in the Start and Build rows.

## Actual

The row's label shares one line with the Failed badge, View output, Run and Edit, which are `shrink-0`. The label gets about 60 px and wraps to five lines ("Test — / checks / that the / code still / works"), while the Start and Build rows keep two lines. The Failed state is new with the QA-214 fix, so this is the QA-217 pattern again (secondary controls win the width over the label). At 1920 the row is fine.

Principle: hierarchy; the label outranks the controls.

## Evidence

`.claude/qa/shots/QA-383-before-test-row-label-squeezed-by-failed-badge-1024.png` (the same view as `QA-214-after-failed-row-1024.png`). DOM probe: View output right edge 521, Run 590, Edit 630; no sideways scroll.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-214-narrow.mjs` (runs Test in the fixture, then shots at 1024 and 1920).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
