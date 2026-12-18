---
id: QA-319
title: "Input bar sends command + `\\r\\n` on Windows: in a Git Bash tab every command is followed by an extra empty prompt and a second PROMPT_COMMAND run"
status: fixed
severity: minor
kind: bug
area: terminal (input bar, TerminalSession.svelte)
mode: tauri
found: 2026-12-05
---

## Use case

Run commands from the input bar of a Git Bash tab, then look at the Terminal view or rely on the user's `PROMPT_COMMAND` (git prompt, `history -a`, a title hook).

## Steps

1. Terminal, profile "Git Bash", New tab.
2. Type `echo qa319-1`, `echo qa319-2`, `echo qa319-3` in the input bar.
3. Switch to the Terminal view.

## Expected

Each command is followed by one prompt, like typing it in the terminal.

## Actual

A blank prompt (`$` with nothing after it) appears after every command: 4 prompt-only lines for 3 commands (3 extra). The user's PROMPT_COMMAND runs twice per command: with a `.bashrc` hook that appends a line per prompt, 2 commands typed in the input bar add 4 lines, 3 commands typed in the Terminal view add 3 (`QA-307-308-pass2-b3-hook-once-per-prompt.mjs`). History and blocks are not duplicated (the hook ignores an empty command), so it is noise rather than data corruption.

Cause: `TerminalSession.svelte` `handleCommandSubmit`: `const lineEnding = navigator.userAgent.includes('Windows') ? '\r\n' : '\n'; payload = `${command}${lineEnding}``. Bash reads `\r` as Enter and `\n` as a second Enter. PowerShell tolerates the pair, which is why it went unnoticed; it showed up once Git Bash tabs worked (QA-308). Fix direction: send `\r` alone (what the terminal itself sends on Enter) for every shell.

## Evidence

`.claude/qa/shots/QA-319-before-input-bar-extra-empty-prompt.png`; script output ends `prompt-only "$" lines: 4 ... BUG`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-319.mjs`

## Fix

Fixed in 5bdbc75e: input bar sends one `` for every shell via `commandPayload` (utils/commandPayload.ts); unit test passes (4 tests). Not exercised in a live bash tab.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
