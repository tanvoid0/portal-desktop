---
id: QA-324
title: The "powershell_ise" entry in the New-tab dropdown opens a plain PowerShell console, not the ISE
status: fixed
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

<!-- coder: drop `powershell_ise.exe` from `get_available_shells()` (it cannot run in a PTY), or give it an honest name -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
