---
id: QA-314
title: "PowerShell Core (pwsh 7.7) tab is unusable: commands never run, nothing is echoed, the prompt line repeats, no block or History row ever completes (5 of 5 tabs)"
status: open
severity: major
kind: bug
area: terminal (PowerShell hook script, pwsh)
mode: tauri
found: 2026-12-05
---

## Use case

Pick "PowerShell Core" in the profile dropdown, click New tab, run a command.

## Steps

1. Terminal, profile "PowerShell Core" (a `pwsh.exe` tab; pwsh 7.7.0, PSReadLine 2.4.5 installed from the Store alias in `WindowsApps`), New tab.
2. Run `echo qa314-ran-1` from the input bar, or switch to Terminal view and type it.

## Expected

The command runs and prints; the block and History row complete like in Windows PowerShell.

## Actual

- Nothing is executed: the Terminal view is a column of ~35 identical `PS C:\Users\tanvo>` prompt lines, the typed text is not echoed, no output ever appears (Blocks and History show nothing from the command).
- Rows saved from the input bar: `echo qa314-ran-1` and `$PSVersionTable.PSVersion.ToString()` both `exit_code null`, duration 0, output "" (pending hourglass).
- 5 of 5 fresh PowerShell Core tabs behaved this way. The same flow in "PowerShell" / "Windows PowerShell" tabs works (apart from QA-309's intermittent start).
- Suspect (not confirmed): the OSC 133 hook script's `function Global:PSConsoleHostReadLine { ... [Microsoft.PowerShell.PSConsoleReadLine]::ReadLine($Host.Runspace, $ExecutionContext) ... }` does not work against pwsh 7.7 / PSReadLine 2.4.5, so every read returns at once and the host reprints the prompt in a loop (CPU also stays high while such a tab is open). Existing before the QA-307/308 branch: the PowerShell hook script and the `-NoLogo -NoProfile -NoExit -Command ". '<file>'"` arguments are byte-identical on main (72a9cf2a) and on the fix branch, and both inject for `pwsh`.

## Evidence

`.claude/qa/shots/QA-314-before-pwsh-tab-terminal-view.png`, `.claude/qa/shots/QA-314-before-pwsh-input-bar-commands-never-complete.png`. Script output: `PowerShell Core: 5 of 5 fresh tabs without integration`; probe 2: `terminal view: lines 34 | distinct lines ["PS C:\\Users\\tanvo> "]`, rows `[["$PSVersionTable...",null,0,""],["echo qa314-ran-1",null,0,""]]`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-309-pwsh-tab-integration-rate.mjs "PowerShell Core" 5`, `QA-314-pwsh-tab-terminal-view.mjs`, `QA-314-pwsh-tab-does-the-command-run.mjs` (each opens a pwsh tab and closes it again).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
