---
id: QA-313
title: "Typing `exit` in any shell tab: the History row output is the echoed command plus stray backslashes plus the Process exited banner, and the `exit` block spins forever"
status: fixed
severity: minor
kind: bug
area: terminal (shell exit handling, blocks and history)
mode: tauri
found: 2026-12-05
---

## Use case

Finish a session by typing `exit` in a terminal tab, then look at the History panel and the Command Blocks.

## Steps

1. Terminal, any profile (Command Prompt, PowerShell, Windows PowerShell, Git Bash, WSL), History open.
2. Run `echo a`, then `exit` (input bar, or typed in the Terminal view).
3. Read the new `exit` row in History and the Blocks panel.

## Expected

The `exit` row shows the exit code and duration and no output (or the shell's real output), no control characters. The `exit` block ends (check mark or a "shell closed" state) instead of spinning.

## Actual

Same in all five shells, so not caused by the Git Bash fix:

- The stored output of the `exit` row is `exit\n\\\\\nProcess exited with code: 0` (Git Bash: `exit\n\\\\exit\nProcess exited with code: 0`; after a Ctrl+C the code reads 130, which is bash's real status). It contains the echoed command, two literal backslashes (the `\` of the `ESC \` terminators of the OSC 133 markers leaking through the exit path's output cleaner) and the app's own "Process exited" banner. The row shows it as `\\exit Process exit...` next to the duration.
- The `exit` block in the Blocks panel keeps its spinner after the shell is gone (never completed; 2 spinners on screen after `exit` in cmd, PowerShell, Git Bash, WSL, Windows PowerShell).

## Evidence

`.claude/qa/shots/QA-313-before-exit-block-per-shell-gitbash.png`, `.claude/qa/shots/QA-313-before-gitbash-exit-block-spins-and-stray-backslash.png` (spinning `exit` block, History row `\\exit Process exite...`). Script output per shell: `exit row: [[0,420,"exit\n\\\\\nProcess exited with code: 0"]]; spinners after exit: 2` for cmd.exe, powershell.exe, wsl.exe, Windows PowerShell and `bash.exe`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-313-exit-row-per-shell.mjs` (opens one tab per shell, runs two echoes then `exit`, prints the exit row and spinner count, closes the tab; PowerShell Core is dead, see QA-314, and is reported as `[null,0,""]`). Single Git Bash probe: `QA-313-gitbash-exit-row-output.mjs "<tab title>"`.

## Fix

Root cause (two parts, both on the process-exit path, which is how a shell that ends records its last command): (1) `stripAnsiCodes` ended an OSC sequence at `ESC` alone, so the `\` of each marker's `ESC \` terminator stayed in the text (two markers, two backslashes); (2) `TerminalService.subscribeToOutput` appended every chunk to the tracked command's output, including the exit event's own "Process exited with code" line, and the shell's echo of the typed command stayed in front.

The spinning `exit` block no longer reproduces: `commandBlockStore.endProcess` and `commandHistoryStore.settleProcess` (fa36310f, 4125f1a9, QA-337) close what a dead shell left running. Live, after `exit`: 0 spinning blocks in Git Bash, Command Prompt, PowerShell, Windows PowerShell and WSL.

Fix: the OSC regex takes `BEL` or the whole `ESC \` (plus a stray `ESC \` pass); the exit event is not added to command output; `dropCommandEcho` takes the echoed command off the front of the cleaned output before the row is recorded.

Files: `src/lib/domains/terminal/utils/textUtils.ts`, `src/lib/domains/terminal/services/terminalService.ts`, tests `textUtils.test.ts` (new) and `terminalService.test.ts`. Commit 3915bd5a.

Checks: `npx vitest run src/lib/domains/terminal` 267 passed; eslint --max-warnings 0 and prettier --check on the four files clean; `pnpm check` 0 errors, 0 warnings. Live (dev:web, input bar): `exit` row output is empty in Command Prompt and Windows PowerShell, and the shell's own text in Git Bash ("exit", bash prints it) and WSL ("logout"). Not run: PowerShell Core (dead, QA-314); the Terminal-view (xterm) typing variant of `exit`, which takes the same paths.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
