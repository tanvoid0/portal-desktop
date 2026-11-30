---
id: QA-233
title: "Per-core chart turns some bars orange with no legend, the same orange that means Memory above"
status: open
severity: polish
kind: ux
area: system
mode: tauri
found: 2026-11-30
---

## Use case

Read the System page.

## Steps

1. System page, compare "Last 60 seconds" with "22 logical cores".

## Expected

A legend or caption ("orange = over N%"), or a colour not already used for Memory.

## Actual

Directly under a chart where orange is Memory, some core bars are orange. I first read them as memory.

Principle: one colour, one meaning.

## Evidence

`.claude/qa/shots/QA-233-before-orange-core-bars.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
