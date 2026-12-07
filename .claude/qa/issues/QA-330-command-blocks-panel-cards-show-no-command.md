---
id: QA-330
title: "Cards in the right-hand Command Blocks panel show no command"
status: open
severity: minor
kind: ux
area: terminal
mode: tauri
found: 2026-12-07
---

## Use case

Tell the Command Blocks apart in the right-hand panel.

## Steps

1. At 1280x800, run commands in a Terminal tab.
2. Look at the Command Blocks panel.

## Expected

Each card is titled with its command.

## Actual

The title is 0 px wide in a 291 px card (`CommandBlock.svelte` header).

## Evidence

`.claude/qa/shots/QA-330-before-command-blocks-panel-no-titles.png`

## Repro

manual - steps above

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
