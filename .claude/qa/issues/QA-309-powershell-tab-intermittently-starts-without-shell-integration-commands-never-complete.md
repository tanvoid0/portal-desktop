---
id: QA-309
title: "PowerShell tab sometimes starts without shell integration: blocks spin forever and History rows stay pending (1 in ~8 page loads at first, 5 of 8 once many leftover shells existed)"
status: open
severity: major
kind: bug
area: terminal (shell integration startup)
mode: tauri
found: 2026-12-05
---

## Use case

Open the Terminal (or reload it) and run commands in the PowerShell tab.

## Steps

1. Terminal on a dev instance 2 (PowerShell), History panel open.
2. Reload the page (header "Refresh page"), wait 3.5 s, run `echo a` and `echo b`. Repeat 8-10 times.

## Expected

Every load: blocks finish with a check mark, History rows show exit code, duration and output.

## Actual

In some loads the commands never complete: both blocks keep spinning (they are the manual "no hooks" blocks, so `hasIntegration` was never set for that shell), and both History rows stay at the hourglass; stored rows `exit_code` null, `duration` 0, `output` empty (that is the documented limit for a shell without hooks, but PowerShell has hooks). Not caused by the QA-304 fix (the spinning blocks do not depend on it), but it defeats it. Seen: 1 of 8 loads early in the session, then 5 of 8 in the repro script run after ~65 leftover PowerShell processes had piled up (QA-311). The cause is not known; it may be slow start of the new shell under that load (the hook script not yet sourced), or a lost `listen`: `startShellIntegrationListener` swallows its own errors (`catch {}` in `commandBlockStore.ts`).

## Evidence

`.claude/qa/shots/QA-309-before-powershell-blocks-spin-forever-history-pending.png` (copy of the first catch: two spinning blocks, hourglass rows, `Avg: 74.8ms` from earlier rows). Script output: `load 3: BUG commands never completed (rows 2, exit codes null,null)`.

Observation 2026-12-05 on the QA-307/308 fix build (commit 47b83108): the PowerShell tab that exists at page load started without integration in the first load of the regression run (Terminal 1: 4 History rows pending, 0 stored after reload), and in 2 of 8 loads of the repro script (loads 4 and 6; shots `QA-309-after-powershell-no-integration-script-6.png`, `-7.png`), after about 130 leftover shell processes from earlier reloads (QA-311) had piled up. Same range as the original report, so the Git Bash change neither fixes nor worsens it. Tabs opened with New tab after load were never affected (PowerShell, Windows PowerShell, Command Prompt, WSL, Git Bash: all completed), and a restored Git Bash tab completed in 6 of 6 reloads.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-309-powershell-intermittently-no-integration.mjs 8` (run it after fixing QA-311, or restart the instance first, to separate the two).

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->

## Observation 2026-12-05, second pass (QA-307/308 round-2 build, head 4c615fea): the stalled shell never starts at all, and Git Bash tabs hit it more often

Severity raised from minor to major: the failure is not "no hooks", it is a dead tab.

- What a stalled tab looks like: the Terminal view is completely blank (no prompt, typed text is not echoed), the input bar accepts commands but they stay pending; shot `.claude/qa/shots/QA-307-pass2-before-gitbash-restored-tab-hooks-missing-diagnostics.png` (blank terminal, spinning block `echo qa-diag-...`, hourglass row).
- Process signature (instance 2): the shell process the app spawned exists but has 1 thread, 25 handles and no CPU time, where a healthy one has 83+ handles (bash) or 600+ handles and 9-15 threads (PowerShell). For Git Bash it is the `C:\Program Files\Git\bin\bash.exe` launcher with no `usr\bin\bash.exe` child. Two stalled `powershell.exe` processes from the loads 9 and 10 of a 10-load PowerShell run have the same 1 thread / 25 handles. So the shell is blocked before its own code runs (before it could source the hook script), which fits a ConPTY start-up wait (conhost `--headless --inheritcursor` is waiting for the terminal's cursor-position reply and the restored tab's terminal is not there to answer) rather than a hook problem. That is a guess from the symptom; not verified.
- Only tabs that exist when the page loads (or the app starts) are hit. Tabs made with New tab never stalled (8 of 8 Git Bash in `QA-307-308-pass2-newtab-start-rate.mjs`, about 10 more in this pass, plus the PowerShell/Windows PowerShell/Developer PowerShell ones).
- Rates in this pass: restored Git Bash tab, 8 of 21 page loads (`QA-308-verify-gitbash-after-reload.mjs`: 2/6, 5/10; `QA-307-308-pass2-restored-tab-diagnose.mjs`: first stall on load 5) and again at the first app start of a restart; restored PowerShell tab 2 of 10 (`QA-307-308-pass2-restored-tab-start-rate.mjs "Terminal 1" 10`: loads 9 and 10). The first pass had 0 of 6 Git Bash and about 2 of 8 PowerShell. A fresh instance with few leftover shells already stalled 5 of 10 Git Bash loads, so QA-311 (leftover shells) is not the whole story. Whether the explicit `Git\bin\bash.exe` launcher raises the Git Bash rate (the first build started PATH's `usr\bin\bash.exe` directly) is not separable from here.

Repro: `CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-restored-tab-start-rate.mjs "Terminal 2" 10` (Git Bash tab) or `"Terminal 1"` (PowerShell tab): prints `NOT COMPLETED rows=2 exit=null,null` for each stalled load.
