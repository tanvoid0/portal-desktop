---
id: QA-237
title: "Stray list bullets poke out of the left edge beside every expandable sidebar item"
status: open
severity: polish
kind: ux
area: shell (sidebar)
mode: tauri
found: 2026-11-30
---

## Use case

Scan the sidebar.

## Steps

1. Look at the left edge beside SDK Manager, Projects, GitHub, Utilities.

## Expected

No marks.

## Actual

A half-clipped black dot sits at the window edge on every screen, in both themes. I took it for an unread or status indicator.

Principle: every mark on screen should mean something.

## Evidence

`.claude/qa/shots/QA-237-before-bullets-at-edge.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
