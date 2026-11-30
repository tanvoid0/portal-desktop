---
id: QA-228
title: "At 1024x600 the project Terminal tab is hidden behind the Details panel"
status: open
severity: minor
kind: ux
area: projects/[id]
mode: tauri
found: 2026-11-30
---

## Use case

Switch to the project terminal in a small window.

## Steps

1. Open a project at 1024x600, Overview tab.

## Expected

All five tabs visible (wrap, scroll or collapse the Details panel).

## Actual

Only the ">_" icon of Terminal shows; the label and most of the tab sit under Details. The tab strip is 467px wide in a 366px column and does not scroll.

Principle: responsive layouts never cover navigation.

## Evidence

`.claude/qa/shots/QA-228-before-terminal-tab-covered.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
