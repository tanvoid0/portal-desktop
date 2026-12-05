---
id: QA-308
title: "Git Bash tab (Windows) never gets the shell-integration hooks: every block spins forever and every History row stays pending (no output, exit code or duration)"
status: open
severity: major
kind: bug
area: terminal (shell integration, Rust manager.rs)
mode: tauri
found: 2026-12-05
---

## Use case

Open a Terminal tab with the "Git Bash" profile, run commands, and read the result in the command blocks and in the History panel (the QA-304 fix saves each command's output, exit code and duration from the shell's end-of-command report).

## Steps

1. Terminal, pick "Git Bash" in the profile dropdown, click New tab (a `bash.exe` tab).
2. Open History. Run `echo qa-308-a`, then `ls | grep x`.

## Expected

Each command's block finishes (check mark, exit code, duration) and its History row shows exit status, duration and output, once.

## Actual

Both blocks keep the spinner (`Command Blocks 3 total`, all spinning; the output text is the raw terminal stream including the `tanvo@... MINGW64 ~ $` prompts). Both History rows stay at the hourglass; the stored rows have `exit_code` null, `duration` 0 and empty output, and they never complete. No duplicate rows here (the entry is saved at submit and nothing ever completes it). Nothing is shown to the user.

Cause (code reading, matches what was seen): `src-tauri/portal-core/src/domains/terminal/manager.rs` resolves the Windows Git Bash profile to `("bash.exe", ...)` (~line 93-94), but the branch that writes the OSC 133 rcfile and passes `--rcfile` is guarded by `shell_cmd == "bash"` (~line 310), which is false for `"bash.exe"`. So on Windows the bash hooks are never injected and no `CommandStarted`/`CommandCompleted` event ever arrives. (QA-307, the hook's exit code, can only matter once this works.) The same tab on PowerShell and on Command Prompt completes normally.

## Evidence

`.claude/qa/shots/QA-308-before-gitbash-blocks-spin-forever-history-pending.png` (blocks spinning, History rows hourglass). Instance 2 stored rows for the tab (`ls | grep x`, `echo qa10-a`): `ec=null dur=0 out=""`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-308-gitbash-blocks-spin-forever.mjs` (opens a Git Bash tab, runs the two commands, prints the pending rows, closes the tab again).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
