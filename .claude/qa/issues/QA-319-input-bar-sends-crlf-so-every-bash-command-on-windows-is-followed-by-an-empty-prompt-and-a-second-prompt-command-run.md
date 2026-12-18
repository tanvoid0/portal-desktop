---
id: QA-319
title: "Input bar sends command + `\\r\\n` on Windows: in a Git Bash tab every command is followed by an extra empty prompt and a second PROMPT_COMMAND run"
status: verified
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

Root cause: `handleCommandSubmit` appended `\r\n` on Windows (`navigator.userAgent.includes('Windows')`). Bash reads `\r` as Enter and `\n` as a second Enter, so each command was followed by an empty prompt and a second PROMPT_COMMAND run. PowerShell tolerates the pair, which hid it.

Fix: a new `commandPayload()` builds what goes to the shell: a single-line command is sent as the command plus `\r` (what the terminal itself sends on Enter) for every shell, and only a multi-line command goes as a bracketed paste. `TerminalSession.handleCommandSubmit` and `XtermSession.sendCommand` both use it.

Files: `src/lib/domains/terminal/utils/commandPayload.ts` and `commandPayload.test.ts`, `src/lib/domains/terminal/components/core/TerminalSession.svelte`, `src/lib/domains/terminal/composables/useXtermSession.ts` and `useXtermSession.test.ts`. Commit 5bdbc75e.

Checks: `npx vitest run src/lib/domains/terminal` 267 passed; eslint `--max-warnings 0`, prettier and `pnpm check` (0 errors, 0 warnings) clean. Live (`dev:web`, headless Edge): three commands in a Git Bash tab leave one prompt-only line instead of four. A reviewer confirmed `\r` is right for PowerShell, cmd (ConPTY), bash and zsh.

Not changed: the script runner (`scriptRunner.svelte.ts`, custom scripts) still sends `${command}\n`, as before; it is a different input path. Not run: the Tauri window.

## Verification

Verified. # QA-319 Input bar sends CRLF: every Git Bash command is followed by an empty prompt and a second PROMPT_COMMAND run

- Date: 2026-12-18
- Mode: dev:web (http://localhost:1420, daemon 18421) in headless Edge via Playwright. Not the Tauri window. Fix under test: 5bdbc75e (`commandPayload` sends `\r`). Script: `q318_319.mjs` (second half) in the scratchpad `C:\Users\tanvo\AppData\Local\Temp\claude\s\086502835321\scratchpad`.

## What I ran

1. Git Bash tab. Appended a hook to PROMPT_COMMAND in the tab (`echo p >> <my file>`), typed `echo qa319-1`, `echo qa319-2`, `echo qa319-3` in the input bar, switched to the Terminal view.
   - Terminal view: one prompt after each command, then one live prompt. Prompt-only `$` lines: 1 (the live prompt). Before the fix: 4 for 3 commands.
   - PROMPT_COMMAND hook ran exactly 3 times for 3 commands (before: 2 per command).
   - History: 3 rows (plus the PROMPT_COMMAND assignment row), all exit 0, no duplicates.
   - Screenshot: `QA-319-after-gitbash-terminal-view.png`.
2. PowerShell tab: `Add-Content -Path <my file> -Value x` once: the file has 1 line (ran once), 1 History row. Screenshot: `QA-319-after-powershell-once.png`.
3. Command Prompt tab: `echo x>> "<my file>"` once: the file has 1 line (ran once), 1 History row. Screenshot: `QA-319-after-cmd-once.png`.

## Residuals

- Not tested: WSL and Windows PowerShell input-bar commands; the multi-line (bracketed paste) path the fix adds for commands with newlines (the input bar is single-line, so only AI-suggested scripts reach it).
- Observation (not caused by this fix as far as I can tell): in Command Prompt, which has no shell integration, the last History row shows the pending hourglass until the next command is typed; earlier rows show "?". See `QA-319-after-cmd-once.png`. Same class as the "pending forever" complaint in QA-318, for a shell that cannot report an exit code. Not filed.
- Transient dev-app gate dialog (see QA-311 notes) interfered with one run; scripts wait it out.

## Cleanup

Tabs closed, shells I started killed by tab id, scratch files in the notes folder deleted; no leaks.
