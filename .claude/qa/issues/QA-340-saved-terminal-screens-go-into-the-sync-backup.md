---
id: QA-340
title: "Saved terminal screens go into the Online sync backup, so command text and output travel whatever the Learning switch says"
status: needs-decision
severity: major
kind: ux
area: sync, learning, terminal
mode: tauri
found: 2026-12-07
---

## Use case

Keep terminal command text out of the Online sync backup.

## Steps

1. Run `echo qa290-keep-me` in a tab and leave it open.
2. Make a snapshot with "Include learned patterns" off (done against a local fake server, decrypted).

## Expected

The command is not in it (owner's QA-284 reason: command text should not travel by default).

## Actual

With learned_patterns, learning_events and terminal_command_history all empty, the snapshot still mentions the command; `terminal_sessions.scrollback_buffer_json` holds the screen lines (commands AND their output). Same after "Forget this" on `qa290-forget-me`. A secret printed on screen would travel too, even though Learning refused to store it (not tried with a secret).

## Evidence

Why a decision: `sync/snapshot.rs` `VOLATILE_TABLES` keeps every unlisted table by design; `terminal_command_history` is listed, `terminal_sessions` is not. Strip it, or say so on the page.

## Repro

manual - steps above

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
