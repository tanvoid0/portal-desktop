---
id: QA-313
title: "Typing `exit` in any shell tab: the History row output is the echoed command plus stray backslashes plus the Process exited banner, and the `exit` block spins forever"
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
