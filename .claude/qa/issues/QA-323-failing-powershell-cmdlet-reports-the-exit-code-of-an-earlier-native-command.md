---
id: QA-323
title: A failing PowerShell cmdlet reports the exit code of an earlier native command (for example -1073741510 after an interrupted ping)
status: fixed
severity: minor
kind: bug
area: terminal (PowerShell hooks, exit code)
mode: tauri
found: 2026-12-06
---

## Use case

Run a few commands in a PowerShell tab; read the exit code on the block and in the History row of one that fails.

## Steps

1. Dev instance 2, PowerShell tab ("Terminal 1"), with the QA-320 fix (Ctrl+C works now).
2. Terminal view: `ping -n 30 127.0.0.1`, Enter, Ctrl+C after 2.5 s (the ping row gets exit -1073741510, which is right: STATUS_CONTROL_C_EXIT).
3. Block view: run `Get-Item C:\nope` (a cmdlet, no native program involved).

## Expected

The block and the History row show a small exit code for the failed cmdlet (1), the same as for any failed cmdlet in a fresh tab.

## Actual

The block header and the error card both say `exit -1073741510` and the History row stores `exit_code -1073741510` (the ping's code), 345 ms later. Every later failing cmdlet in that tab shows the same stale number until another native command runs. The failed icon and the error text are right; only the number is wrong. Seen in the QA-320 live run (`QA-320-live-run-results-2026-12-06.txt`, line for `Get-Item C:\nope`).

Where: `src-tauri/portal-core/src/domains/terminal/manager.rs` line 778, in the PowerShell hook: `$code = if ($?) { 0 } elseif ($global:LASTEXITCODE) { $global:LASTEXITCODE } else { 1 }`. `$LASTEXITCODE` belongs to the last native program and survives later cmdlets, so a failed cmdlet takes it whenever an earlier native command left a non-zero value. Not new with the QA-320 fix (that only made Ctrl+C reach the ping so it ends with a non-zero code); reading the code, any earlier failing native command (`cmd /c exit 5`) should give the same, not run separately.

## Evidence

`.claude/qa/shots/QA-323-before-failing-cmdlet-shows-stale-exit-code.png` (block "Get-Item C:\nope" with the red `exit -1073741510` badge, twice).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-320-live-powershell.mjs "Terminal 1" QA-323-repro` (prints `"Get-Item C:\nope" -> [{"exit":-1073741510,...}]`; needs a PowerShell tab on a dev instance 2).
