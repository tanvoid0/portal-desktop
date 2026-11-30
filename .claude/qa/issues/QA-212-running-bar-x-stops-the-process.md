---
id: QA-212
title: "The X on the top \"running\" bar stops the process, but looks like \"dismiss\""
status: open
severity: major
kind: ux
area: shell (running bar)
mode: tauri
found: 2026-11-30
---

## Use case

Get the progress bar out of my way while my dev server keeps running.

## Steps

1. Start a long-running action.
2. Hover the X at the right end of the bar under the title bar, then click it.

## Expected

A labelled Stop control (stop icon plus tooltip), or an X that only hides the bar.

## Actual

A bare X with no visible label or tooltip (its accessible name is "Stop npm run dev"). One click ends the process, no confirm, no undo. With "+1" in the bar it ended the older of two identical runs, with nothing saying which.

Principle: icons must say what they do; destructive actions must not look like closing a banner.

## Evidence

`.claude/qa/shots/QA-212-before-x-without-tooltip.png`, `.claude/qa/shots/QA-212-before-x-stopped-the-run.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
