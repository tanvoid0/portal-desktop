---
id: QA-284
title: "Learned patterns go into the Online sync snapshot; only the activity history is left out"
status: needs-decision
severity: minor
kind: ux
area: settings/learning, sync
mode: tauri
found: 2026-12-05
---

## Use case

A user reads the Learning page and expects what Portal remembers to stay on this machine.

## Expected

QA-277 expected "stays on this machine".

## Actual

Online sync snapshots include learned patterns; only `learning_events` is stripped. The Learning page now says: kept locally, and the learned items (not the activity history) go with your sync backup.

## Decision needed (owner)

Keep as is with the honest wording, or strip learned patterns from the snapshot too (a behaviour change in the sync snapshot builder), or add a switch.

## Evidence

Found by code reading while fixing QA-277.

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
