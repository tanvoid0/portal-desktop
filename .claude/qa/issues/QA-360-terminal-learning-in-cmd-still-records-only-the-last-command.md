---
id: QA-360
title: "Terminal learning in a shell without integration (cmd.exe) still records only the last command, when the shell exits"
status: fixed
severity: minor
kind: bug
area: learning / terminal
mode: tauri
found: 2026-12-07
---

## Use case

Learning is On and I work in a Command Prompt tab.

## Steps

1. Settings > Learning: learning On.
2. Terminal: open a Command Prompt tab, run `echo one`, then `echo two`.
3. Settings > Learning > Learned.

## Expected

Both commands are listed, as in a PowerShell or Git Bash tab (QA-305).

## Actual

Neither is listed. cmd has no hooks to report that a command ended, so the only end Portal sees is the shell process exit, and only the last tracked command is learned then.

## Evidence

Found by code reading while fixing QA-305 (`TerminalSession.svelte` `handleCommandSubmit` has a `hasIntegration` branch; `terminalService.ts` learns an unreported command only in `completeCurrentCommand`). Not seen live.

## Repro

manual - steps above. Fix direction: learn at submit time for shells without integration (outcome unknown), or say on the Learning page that those shells are not recorded.

## Fix

A shell without integration now learns each command when it is sent (outcome unknown), via submitCommand learnNow; the exit no longer learns the last one again. Unit tests in terminalService.test.ts. No MCP impact.

## Verification

<!-- qa-tester -->
