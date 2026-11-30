---
id: QA-229
title: "The project page offers no way to remove the project"
status: open
severity: minor
kind: ux
area: projects/[id]
mode: tauri
found: 2026-11-30
---

## Use case

I added the wrong folder and want to back out.

## Steps

1. Open the project. Open More. Open Edit.

## Expected

"Remove from Portal" in More (or at the bottom of Edit).

## Actual

More: Open folder, Terminal, Edit, Deploy, Star, Re-detect stack. Edit has Cancel and Update only. Delete is on the Projects list row (right-click; the row also shows a "..." on hover), never on the project's own page. I found it by trying things.

Principle: provide an obvious way back.

## Evidence

`.claude/qa/shots/QA-229-before-more-menu-without-delete.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
