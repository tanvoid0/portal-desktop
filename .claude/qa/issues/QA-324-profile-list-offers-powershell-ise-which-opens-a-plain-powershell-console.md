---
id: QA-324
title: The "powershell_ise" entry in the New-tab dropdown opens a plain PowerShell console, not the ISE
status: verified
severity: minor
kind: bug
area: terminal (profiles, available_shells in src-tauri/src/domains/terminal/commands.rs)
mode: tauri
found: 2026-12-06
---

## Use case

Open the Terminal, pick "powershell_ise" in the profile dropdown, New tab, expecting the PowerShell ISE or a clearly named shell.

## Steps

1. Terminal, profile dropdown: the list contains "powershell_ise" (the raw executable name, because `get_terminal_profiles` has no display name for it).
2. Pick it, New tab.

## Expected

Either ISE (a separate GUI window, which a PTY tab cannot host) or no such entry.

## Actual

The entry is shown by its file name, and the tab starts a normal `powershell.exe` console: `ShellKind::of_exe` in `portal-core/src/domains/terminal/manager.rs` maps `powershell_ise` to `PowerShell`. Same kind of mismatch as QA-317 (the list offers something Portal then replaces with another shell), found while fixing it.

## Fix

Fixed in def41733 (the autopilot session, together with QA-328): `powershell_ise.exe` is removed from `WINDOWS_SHELLS` in `src-tauri/src/commands.rs`, with a test. Clippy was clean; not seen live by the coder.

## Verification

Verified.

- Date: 2026-12-18
- Mode: dev:web (UI http://localhost:1420, daemon 18421) in headless Edge via Playwright, not the Tauri window.

**What I ran**
- Checked the machine: `where` finds `powershell_ise.exe` on PATH (C:\Windows\System32\WindowsPowerShell\v1.0), so the old code would have listed it. Also on PATH: cmd.exe, powershell.exe, pwsh.exe, bash.exe (Git), wsl.exe. Not installed: zsh.exe, fish.exe.
- The page's own call: `/rpc/get_system_info` (status 200). `get_terminal_profiles` is not an rpc of its own (the rpc answers `unknown_command`); it is an internal function whose result comes back as `terminal_profiles` inside `get_system_info`.
  - `available_shells`: `["cmd.exe","powershell.exe","pwsh.exe","bash.exe","wsl.exe"]`.
  - `terminal_profiles.available_shells`: Command Prompt -> cmd.exe, PowerShell -> powershell.exe, PowerShell Core -> pwsh.exe, Git Bash -> bash.exe, WSL -> wsl.exe.
  - `terminal_profiles.windows_terminal` (read from Windows Terminal settings): PowerShell (pwsh), Windows PowerShell, Command Prompt, Azure Cloud Shell, Ubuntu, Developer Command Prompt for VS 18, Developer PowerShell for VS 18, PowerShell (Core). No ISE.
  - No match for `ise` / `powershell_ise` anywhere in the 1756-byte payload.
- New-tab profile dropdown in the UI (opened by hand): Command Prompt, PowerShell, PowerShell Core, Git Bash, WSL, Windows PowerShell, Ubuntu. No `powershell_ise`. Every shell that exists here is present (cmd, powershell, pwsh, bash, wsl) plus the usable Windows Terminal profiles (Windows PowerShell, Ubuntu); the VS developer prompts and Azure Cloud Shell stay hidden as before (QA-317).
- Stored data: `list_terminal_sessions` returned 74 saved sessions; I loaded each with `load_terminal_session` and none mentions `powershell_ise`. `get_terminal_processes` and `get_settings_command` have no mention either. A fresh browser profile's localStorage (`portal-terminal-state`, `portal-terminal-widget-rail`) has none.

**Result:** the entry is gone, the other shells are all still there. Verified.

**Residuals / could not cover**
- The persisted tab list of the owner's real window (its own localStorage, `portal-terminal-state`) is not reachable from a separate browser profile, so I could not read it. If an old tab there has shell `powershell_ise.exe`, `ShellKind::of_exe` still maps it to PowerShell (manager.rs ~line 921), so it would open plain PowerShell as before, not fail.
- I did not run the old build for a before shot; the before state comes from the issue text plus the fact that the exe is on PATH here.

**Evidence:** QA-324-after-new-tab-profile-dropdown.png (same folder).

**Cleanup:** the tabs this check created (fresh browser profile starts a `Terminal 1`) were removed over rpc by tab id (process killed, session deleted, History cleared). No running terminal process of mine is left.
