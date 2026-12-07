---
id: QA-335
title: "The \"+\" buttons in Suggested have no accessible name"
status: open
severity: minor
kind: ux
area: settings/languages, settings/package-managers
mode: tauri
found: 2026-12-07
---

## Use case

Add a suggested language or package manager with a screen reader.

## Steps

1. Settings > Languages > Suggested.

## Expected

Each "+" button says which item it adds.

## Actual

14 of 14 per-item "+" buttons have no text, aria-label or title; a screen reader hears "button" with nothing saying which language it adds. Package Managers uses the same component.

## Evidence

`.claude/qa/shots/QA-335-before-suggested-add-buttons-have-no-name.png`

Where: `settings/components/shared/ItemSuggestedList.svelte` (add `aria-label="Add {item.name}"`).

## Repro

manual - steps above

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
