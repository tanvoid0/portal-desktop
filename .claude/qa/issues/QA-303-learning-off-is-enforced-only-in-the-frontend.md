---
id: QA-303
title: "Learning Off is checked only in the UI; the learn_pattern, record_learning_event, record_pattern_outcome and learn_preference rpc commands still record"
status: open
severity: minor
kind: bug
area: learning (Rust commands)
mode: tauri
found: 2026-12-05
---

## Use case

Learning is Off; something other than the app's own UI calls the rpc surface (a script, an agent through the Portal MCP, a future caller).

## Expected

"Portal records nothing new" (the Learning page text) is true for every caller.

## Actual

`src-tauri/src/domains/learning/commands.rs` (lines ~8, 23, 37, 67) never reads `ml_enabled`. Today every in-app caller goes through the frontend `patternCollector`, which now gates correctly (QA-283, QA-286), and the crew MCP does not call these commands, so nothing records in practice. The Rust `record_action_outcome` in autonomy_service.rs also skips the check but has no caller.

## Evidence

Review of the QA-283/285/286/287 commit, by code reading.

## Repro

Call `/rpc/learn_pattern` with learning Off and read the pattern back. Fix direction: check `ml_enabled` in the Rust commands (one helper), return a clear "learning is off" result, and keep the frontend gate.

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
