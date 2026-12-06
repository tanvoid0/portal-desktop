---
id: QA-320
title: Ctrl+C does not interrupt a running command in a PowerShell tab (Git Bash tab is fine)
status: open
severity: major
kind: bug
area: terminal (PowerShell hooks / ConPTY input)
mode: tauri
found: 2026-12-06
---

## Use case

Start a long-running command in the Terminal (`ping -n 30 127.0.0.1`, `Start-Sleep 30`, a dev server) and stop it with Ctrl+C.

## Steps

1. Terminal on a dev instance 2, tab "Terminal 1" (PowerShell, the default shell), Terminal view (the "Terminal view (interactive apps)" toggle).
2. Click into the terminal, type `ping -n 30 127.0.0.1`, Enter. Replies start scrolling.
3. Press Ctrl+C. Wait 2.5 s. Type `echo qa309-after-ctrlc`, Enter.

## Expected

The ping stops with `^C`, the prompt comes back and the echo runs (as in any terminal; as in the Git Bash tab, below).

## Actual

Ping keeps printing replies for the full 30 s, the typed `echo` is not echoed and does not run until the ping ends. `Start-Sleep 20` behaves the same (the screen is frozen on the typed line). Nothing but closing the tab stops a runaway command.

- Same result with the byte sent straight to the backend, bypassing the xterm: `send_terminal_input` with `\u0003` to the tab's process, while `Start-Sleep 20` runs: no effect. So it is not a key-handling bug in the page.
- Git Bash tab, same keyboard path (`sleep 20`, Ctrl+C): the prompt comes back, the next command runs.
- Seen on both builds of the QA-309 live run: the fix build (`fix/qa-309-dead-restored-tabs`, 98ff4c5a) and the control build (main f18143a8, no fix), so it is not caused by the QA-309 change.
- Suspect (not verified): how a PowerShell tab is started. `manager.rs` launches it with `-NoLogo -NoProfile -NoExit -Command ". '<temp profile>'"` and the profile overrides `PSConsoleHostReadLine` (about lines 257 to 267). Worth checking whether the shell is left in a state where the console's Ctrl+C is not delivered to the running pipeline, for example by trying the same ping in a PowerShell started without the hook.

## Evidence

`.claude/qa/shots/QA-320-before-powershell-ctrl-c-does-not-interrupt-ping.png` (taken on the control build: the ping replies after Ctrl+C, the typed echo never ran; the build does not matter, the fix build gave the same screen text in the script output).

Script output: `Terminal 1 / ping -n 30 127.0.0.1 -> NOT INTERRUPTED (the command kept running, the next command did not run)`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-320.mjs "Terminal 1" "ping -n 30 127.0.0.1"` (a PowerShell tab on a dev instance 2; `"Terminal 2" "sleep 20"` for the Git Bash comparison, which prints INTERRUPTED when the tab started; a stalled tab, QA-309, shows a blank screen and is not a valid run).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
