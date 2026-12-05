---
id: QA-304
title: "Terminal command history is never saved: save_command_history rejects every entry (missing field tab_id), shown only in the console"
status: open
severity: major
kind: bug
area: terminal (command history persistence)
mode: tauri
found: 2026-12-05
---

## Use case

Run commands in the Terminal, close or reload Portal, and find them again in the Terminal's History panel.

## Steps

1. Open Terminal, run `echo QA-304 history`, then `exit` (history is saved when the shell ends).
2. Watch the console. Reload the Terminal page, open the History panel (History button).

## Expected

The commands are stored and listed again after the reload; a save that fails tells the user.

## Actual

The console shows `Failed to save command history: Error: invalid args 'entries' for command 'save_command_history': missing field 'tab_id'`. After the reload the History panel says "No commands executed yet". Nothing on screen reports the failure.

Cause (proved over rpc): `saveToBackend` in `src/lib/domains/terminal/stores/commandHistoryStore.ts` sends each entry with camelCase keys (`tabId`, `exitCode`), but the Rust `CommandHistoryEntry` in `src-tauri/src/domains/terminal/commands.rs` (~line 428) has no `#[serde(rename_all = "camelCase")]` and wants `tab_id` / `exit_code`. `save_command_history` with `tabId` entries returns `{"error":"save_command_history: bad argument 'entries': missing field 'tab_id'"}`; the same call with `tab_id`/`exit_code` entries succeeds and `load_command_history` returns them. The loader hands back snake_case keys too, so check the load mapping when fixing. Saving is also only attempted from `completeCurrentCommand`, i.e. when the shell process exits (see QA-305), so a normal session never saves at all.

## Evidence

`.claude/qa/shots/QA-304-before-terminal-history-empty-after-reload.png`, `.claude/qa/shots/QA-304-before-terminal-history-empty-script.png`; console line above. Rpc proof on instance 2 with a throwaway tab id `QA-304-tab` (removed again).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-304-terminal-history-save-fails.mjs` (runs `echo` then `exit` in the Terminal; set `PORTAL_RPC_PORT` for another instance).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
