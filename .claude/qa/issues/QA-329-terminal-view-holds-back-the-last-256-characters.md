---
id: QA-329
title: "Terminal view holds back the last 256 characters until the shell prints again"
status: open
severity: major
kind: bug
area: terminal
mode: tauri
found: 2026-12-07
---

## Use case

Read a command's output in the Terminal view.

## Steps

1. In a Git Bash, pwsh or Windows PowerShell tab, Terminal view, print 60 lines.
2. Wait 8 s.

## Expected

All 60 lines and the next prompt are shown.

## Actual

In all three shells the view stops at line 41 or 44 with no prompt.

## Evidence

`.claude/qa/shots/QA-329-before-view-holds-back-tail-gitbash.png`, `.claude/qa/shots/QA-329-before-view-holds-back-tail-powershellcore.png`, `.claude/qa/shots/QA-329-before-view-holds-back-tail-windowspowershell.png`

Where (confirmed by code reading): `src/lib/domains/terminal/utils/osc8.ts` `injectOsc8Links` keeps a tail; `composables/useXtermSession.ts:262-276` flushes it only on `exit`, with no timed flush.

## Repro

manual - steps above

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
