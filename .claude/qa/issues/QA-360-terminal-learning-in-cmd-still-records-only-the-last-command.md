---
id: QA-360
title: "Terminal learning in a shell without integration (cmd.exe) still records only the last command, when the shell exits"
status: verified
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

Verified.

Date 2026-12-18, mode dev:web (headless Edge, http://localhost:1420, dev daemon 18421; the terminal runs on the dev daemon).

Steps
1. Settings > Learning: Learning On, level Medium (already so on the dev instance).
2. /terminal, shell dropdown > Command Prompt (tab shows "Command Prompt").
3. In the input bar ran `echo qa360alpha`, then `echo qa360beta` (both produced their blocks and output). The tab was left open: no shell exit.
4. Opened Settings > Learning and searched the page text.

Saw
- Both unique strings "qa360alpha" and "qa360beta" are on the Learning page (before the fix only a command still tracked at exit was learned, and neither appeared without exit). Learned while the shell was still running, so it is the learn-at-submit path.
- Not checked: the exact row wording in the Learned list (read as page text only), and that the later shell exit does not add a duplicate (covered by the new unit test in terminalService.test.ts, not rerun here).
- Shots: QA-360-after-two-commands.png, QA-360-after-learning-page.png.
- Note: the two QA commands are now in the dev instance's learned data/activity; harmless, dev DB only.
