---
id: QA-314
title: "PowerShell Core (pwsh 7.7) tab is unusable: commands never run, nothing is echoed, the prompt line repeats, no block or History row ever completes (5 of 5 tabs)"
status: verified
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

Root cause (confirmed with a real ConPTY, pwsh 7.7.0 / PSReadLine 2.4.5): the hook script replaced `PSConsoleHostReadLine` with a function that calls `[Microsoft.PowerShell.PSConsoleReadLine]::ReadLine($Host.Runspace, $ExecutionContext)`. PSReadLine 2.4.5 has no two-argument `ReadLine`: its overloads are `(runspace, intrinsics, bool? lastRunStatus)` and `(runspace, intrinsics, CancellationToken, bool? lastRunStatus)` (Windows PowerShell's PSReadLine 2.0.0 still has the two-argument one, which is why only the pwsh tab was dead). The call throws, the function returns no line, the host draws the prompt again at once and loops: no echo, no command, ~35 identical prompt lines, high CPU. The suspect in the issue was right; the hook script was not changed by the QA-307/308 branch.

Fix (`manager.rs`, `POWERSHELL_OSC133_PROFILE`): pick the call by what the loaded PSReadLine has. Where `ReadLine(runspace, engine)` exists (2.0.0, Windows PowerShell) the hook calls it directly, as before this branch. Where it does not (pwsh) the hook calls PSReadLine's own `PSConsoleHostReadLine` as its first statement (that function reads `$?` first thing, for its prompt colouring; that `$?` carries into a function called this way was checked by hand with a stand-in, no test covers the colouring). The `A`/`C` markers sit in a `try/catch` so they can never eat the line. The first version (e34b3651) went through PSReadLine's function on both, which regressed QA-320 on Windows PowerShell: `ctrl_c_interrupts_start_sleep_in_a_powershell_tab` lost the Ctrl+C at a fresh prompt in 5 of 6 and 3 of 6 runs, while the old profile passed 6 of 6 beside it.

Checks: real ConPTY tests (`cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml domains::terminal::manager::hooked_tab_tests -- --ignored --test-threads=1`, 3 passed): `pwsh_tab_runs_each_typed_command_and_reports_it` (a `create_process` pwsh tab runs `Get-Item <missing>` -> 1, `Write-Output` -> 0 with its output inside the block, `cmd /c exit 3` -> 3; 3 starts, 4 prompts in all, so no prompt loop), `windows_powershell_tab_runs_each_typed_command_and_reports_it` (same scenario, Windows PowerShell, no regression). A control test that ran the old script in a pwsh tab (the typed command never ran, the prompt was redrawn more than 5 times) passed at e34b3651 and was removed after review: it used fixed sleeps and a second ConPTY harness only to exercise deleted code. The overload list above is the standing evidence. The PowerShell cursor-reply tests pass, and the two QA-320 Ctrl+C tests passed 8 of 8 runs each after the direct call was restored.

Needs a live run (tester): open a "PowerShell Core" tab, run `echo qa314-ran-1` from the input bar and in Terminal view; the command runs, the block and History row complete. QA-323 (stale `$LASTEXITCODE`) is unchanged.

## Verification

2026-12-07, mode tauri, throwaway dev instance 2 (empty DB, CDP 9223, daemon 18422), build of main b3a83b21 (code de8eb46b plus another session's uncommitted transcripts.rs/lib.rs), real keystrokes over CDP. **Result: verified** (lead's call; the tester proposed `reopened`).

pwsh tab: commands run from the input bar and Terminal view with right exit codes, one prompt per command (1 to 6 over 5 commands), 20 s idle +0.01 s CPU and no output; Up-arrow, Tab completion, two-line command work. Terminal view still shows each command's output only after the next one (8 of 8). That is QA-329: it happens in Git Bash and Windows PowerShell too, and the code predates this fix.

Ctrl+C: pwsh 40/40 and Windows PowerShell 40/40 (10 fresh tabs each, 5 Terminal view, 5 input bar: fresh prompt, running `Start-Sleep 30`, running `ping -t 127.0.0.1`, later empty prompt; next command ran every time). Windows PowerShell also ran the two echo commands.

Shots: `.claude/qa/shots/QA-314-after-pwsh-*.png`, `.claude/qa/shots/QA-314-after-ctrlc-*.png`, `.claude/qa/shots/QA-314-after-windows-powershell-terminal-view.png`
