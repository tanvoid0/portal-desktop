---
id: QA-303
title: "Learning Off is checked only in the UI; the learn_pattern, record_learning_event, record_pattern_outcome and learn_preference rpc commands still record"
status: verified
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

Root cause: only the frontend `patternCollector` read `ml_enabled`; the Rust write paths never did.

- The gate is in `LearningService` (`learn_pattern`, `record_event`, `record_pattern_outcome`, `learn_preference`), so every caller of the four rpc commands goes through it. Off returns `Err("Learning is turned off, so nothing was recorded")`; a setting that cannot be read also refuses (fail closed) and is logged.
- The user's own settings (on/off, level) no longer go through `learn_preference`, so they still save while learning is off. New `domains/learning/services/learning_settings.rs`; `get_ml_enabled` uses the same read as the gate.
- `AutonomyService::record_action_outcome` skips only the learned pattern when learning is off, or when the setting cannot be read (logged); its approval record still stands and the call succeeds.
- Frontend gate unchanged.

Files: `src-tauri/portal-core/src/domains/learning/services/{learning_settings.rs,learning_service.rs,mod.rs}`, `src-tauri/portal-core/src/domains/autonomy/services/autonomy_service.rs`, `src-tauri/src/domains/learning/commands.rs`.

Checks: `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml learning` 8 passed (temp DB: off refuses all four writes and stores nothing, already-learned rows untouched, unreadable setting refuses, level saves while off, autonomy outcome not learned). `cargo check` of the app crate clean. Not run live against `/rpc`.

## Verification

2026-12-07, mode tauri, instance 2 (rpc 18422), build C:\build\qa-live-20261207 (b3a83b21 + other sessions'
uncommitted edits). Called the rpc surface and read the instance DB read-only before and after.

- `set_ml_enabled {enabled:false}`, then `learn_pattern`, `record_learning_event`, `record_pattern_outcome`
  (on existing pattern 76) and `learn_preference`: all four answered HTTP 500
  "Learning is turned off, so nothing was recorded". Row counts (patterns 76, activity 222, preferences 1)
  and row 76 (frequency 1, success 1.0, last_used) unchanged; no row mentions the test values.
- While off: `set_ml_intensity` light then deep read back as set; `set_sync_learned_patterns` true then false
  read back; `set_ml_enabled false` again saved.
- `set_ml_enabled true`: the same four calls succeeded (patterns 77, activity 223, preferences 4; row 76
  frequency 2, success 0.5).
- Not checked: `AutonomyService::record_action_outcome` (no caller).
