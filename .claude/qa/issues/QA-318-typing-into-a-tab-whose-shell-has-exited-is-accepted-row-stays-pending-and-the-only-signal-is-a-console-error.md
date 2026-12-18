---
id: QA-318
title: "Typing into a tab whose shell has exited is accepted: the History row stays pending forever and the only signal is a console error (no toast)"
status: fixed
severity: minor
kind: bug
area: terminal (input bar, TerminalSession.svelte)
mode: tauri
found: 2026-12-05
---

## Use case

A shell ends (`exit`, or `false` in a bash started with `set -e` in its rc, found in QA-307/308 scenario B1) and the user keeps typing in the input bar of that tab.

## Steps

1. Terminal, New tab (PowerShell), History open. Run `exit`.
2. Type `echo after-exit` in the input bar and press Enter.

## Expected

The tab says the shell has exited (inline notice or toast) and the command is not recorded as running, or the shell is restarted.

## Actual

The command is accepted: a History row `echo after-exit` is added with the hourglass and never completes (`exit_code` null). Console: `Failed to send input: Error: No stdin handle found for process` (`terminalService.ts:65`, from `TerminalSession.svelte` `handleCommandSubmit`). No toast. The Terminal view only shows the earlier `Process exited with code: N`. The `catch` in `handleCommandSubmit` completes the block with exit code 1 but never tells the user and leaves the History entry added just before `running: true`. Same with Git Bash after `false` under `set -e` (B1: row `echo after-false` pending).

## Evidence

`.claude/qa/shots/QA-318-before-input-after-shell-exit.png`. Script output: `rows [["echo qa318-after-exit",null,0]]`, `console errors after typing: ["Failed to send input: Error: No stdin handle found for process"]`, `toasts visible: []`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-318.mjs`

## Fix

Fixed in e60fee17: input to an exited shell is refused with a toast and a log line, no pending row (utils/sendFailure.ts); 8 unit tests pass. Not exercised in a live tab.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
