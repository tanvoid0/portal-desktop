---
id: QA-317
title: "The WSL, Ubuntu and Command Prompt profiles silently open Windows PowerShell (frontend swaps any shell without hooks for the workspace default)"
status: open
severity: major
kind: bug
area: terminal (profiles, resolveSessionSettings.ts)
mode: tauri
found: 2026-12-05
---

## Use case

Open the Terminal, pick "WSL" (or "Ubuntu", or "Command Prompt") in the profile dropdown and click New tab, to get a Linux shell (aliases like `ll`, `~/.bashrc`, coloured PS1) or cmd.

## Steps

1. Terminal, profile dropdown, "WSL", New tab. Open the Terminal view.
2. Type `$PSVersionTable.PSEdition`. Repeat for "Ubuntu" and "Command Prompt".

## Expected

A WSL / Ubuntu / cmd shell: a Linux prompt (`user@host:~$`) or `C:\Users\...>`, and `ll` or `ver` work.

## Actual

All three tabs show `PS C:\Users\tanvo>` and answer `Desktop` (Windows PowerShell). The tab bar keeps the Linux icon and the tab's stored `shell` says `wsl.exe` / `Ubuntu` / `cmd.exe`, so nothing tells the user. Process tree of the app confirms it: the WSL tab's shell is a `powershell.exe -NoLogo -NoProfile -NoExit -Command ". ...portal_osc133_dev_ps_*.ps1"`; no `wsl.exe` and no `cmd.exe` is started (the only `wsl.exe` processes are Docker Desktop's). `ll` and `cmd`-only commands fail with PowerShell errors.

Cause: `src/lib/domains/terminal/utils/resolveSessionSettings.ts` `resolveSessionSettings()`: `if (!shellSupportsIntegration(shell) && shellSupportsIntegration(workspaceShell)) shell = workspaceShell;` and `INTEGRATION_FAMILIES = {powershell, pwsh, zsh, bash}`. wsl, cmd and the Ubuntu profile have no hooks, so they are replaced by the workspace default (PowerShell). The comment says it exists to upgrade stale `cmd.exe` project tabs, but it also overrides an explicit choice in the profile dropdown. The Rust side (`create_process`) would start `wsl.exe` / `cmd.exe` correctly; it is never asked to. Not part of the QA-307/308 change (frontend, and it is the same on main); earlier "Command Prompt tab" and "WSL tab" verification passes in QA-304 / QA-308 therefore exercised PowerShell, not cmd or WSL.

This is a product call as well as a bug: if blocks/History need hooks, the tab should still start the shell the user picked (without blocks, as `shellSupportsIntegration` implies) or the profile list should not offer shells it cannot open. Filed as a bug because the UI shows the opposite of what happens.

## Evidence

`.claude/qa/shots/QA-317-before-wsl-profile-opens-powershell.png`, script output below. Earlier shots from the same finding: `QA-308-pass2-after-profile-wsl-which-bash.png`, `QA-308-pass2-after-profile-ubuntu-which-bash.png`.

```
Command Prompt: tab.shell=cmd.exe; screen: ["PS C:\Users\tanvo> $PSVersionTable.PSEdition","Desktop", ...] -> IT IS WINDOWS POWERSHELL
WSL: tab.shell=wsl.exe ... -> IT IS WINDOWS POWERSHELL
Ubuntu: tab.shell=Ubuntu ... -> IT IS WINDOWS POWERSHELL
```

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-317.mjs`

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
