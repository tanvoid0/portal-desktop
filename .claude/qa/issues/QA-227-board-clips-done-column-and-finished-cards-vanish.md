---
id: QA-227
title: "The board does not fit its three columns: Done is cut off and a finished card slides out of view silently"
status: fixing
severity: minor
kind: ux
area: tasks
mode: tauri
found: 2026-11-30
---

## Use case

Move a card to Done.

## Steps

1. Tasks, Kanban, 1280x800. Click the status icon on an In Progress card.
2. Repeat the view at 1024x600.

## Expected

Three columns fit (narrower columns or a collapsible project rail), and a move has a short confirmation with Undo.

## Actual

At 1280 the Done column shows only its heading and half of a card, no count. At 1024 Done is not visible at all and In Progress is clipped. One click on the card's icon-only status button (tooltip "Toggle task status", which does not say what it will become) moved my In Progress card into that off-screen column with no toast and no undo.

Principle: keep the destination of a move visible.

## Evidence

`.claude/qa/shots/QA-227-before-done-clipped-1280.png`, `.claude/qa/shots/QA-227-before-done-hidden-1024.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
