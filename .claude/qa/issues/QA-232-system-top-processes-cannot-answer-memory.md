---
id: QA-232
title: "System \"Top processes\" lists five by CPU only, so I cannot tell what is using memory"
status: open
severity: minor
kind: ux
area: system
mode: tauri
found: 2026-11-30
---

## Use case

"How is my machine doing?" The footer showed RAM 97% in red; who is using it?

## Steps

1. System page, scroll to Top processes.

## Expected

Sortable CPU and Memory columns (or "Top by memory"), and the heading says what it is ranked by.

## Actual

Five rows ordered by CPU, headers not clickable, ranking not stated. The biggest memory users need not appear at all, and rows of 17 MB sit at the top of a "top processes" list.

Principle: a dashboard should answer the question it raises.

## Evidence

`.claude/qa/shots/QA-232-before-top-processes-cpu-only.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
