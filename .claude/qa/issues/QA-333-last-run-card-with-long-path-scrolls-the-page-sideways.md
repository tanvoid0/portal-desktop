---
id: QA-333
title: "Actions > History: the \"Last run\" card with a long project path makes the whole page scroll sideways"
status: open
severity: minor
kind: bug
area: projects/actions
mode: tauri
found: 2026-12-07
---

## Use case

Read why a run was refused.

## Steps

1. Have a project at a long path, window 1280x800.
2. Run a fan-out workflow whose `items_file` is missing.

## Expected

Path and error wrap inside the card.

## Actual

The path runs past the card, the main pane scrolls horizontally (65 px) and can cut off the page title and tabs; the error box has its own horizontal scrollbar (68 px).

## Evidence

`.claude/qa/shots/QA-333-before-last-run-card-overflows.png`

Likely place: `LastRunCard.svelte` (path in the card description has no `break-all`).

## Repro

manual - steps above

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
