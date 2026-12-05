---
id: QA-307
title: "Bash terminal: the shell-integration hook always reports exit code 0, so every bash command in history and blocks reads as succeeded"
status: open
severity: minor
kind: bug
area: terminal (shell integration, Rust)
mode: tauri
found: 2026-12-05
---

## Use case

Run a failing command in a Portal Terminal tab that uses bash, then look at the command block or the History panel.

## Expected

A failing command shows its real non-zero exit code.

## Actual

The bash hook's precmd in `src-tauri/src/domains/terminal/manager.rs` (~lines 339-342) sets `__portal_osc133_suppress=1` before `local st=$?`, so `$?` is the exit status of that assignment (0), not of the user's command. Every bash command is reported with exit code 0. Learning's `success` reads the process exit code, not this one, so learning is unaffected.

## Evidence

Found by code reading during the review of the QA-304/306 fix. Not seen live (PowerShell and pwsh were the shells tested).

## Repro

manual - in a bash tab run `false`, then look at its block or the History panel: expected exit 1, shows 0. Fix direction: capture `$?` into a local first, before any other statement in precmd.

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
