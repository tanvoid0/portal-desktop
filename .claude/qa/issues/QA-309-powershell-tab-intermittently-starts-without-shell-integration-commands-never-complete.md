---
id: QA-309
title: "PowerShell tab sometimes starts without shell integration: blocks spin forever and History rows stay pending (1 in ~8 page loads at first, 5 of 8 once many leftover shells existed)"
status: open
severity: minor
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

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-309-powershell-intermittently-no-integration.mjs 8` (run it after fixing QA-311, or restart the instance first, to separate the two).

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
