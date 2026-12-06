---
id: QA-321
title: Shells started without an xterm never start on Windows: the coder agent's terminal command hangs forever (script runner path too)
status: open
severity: major
kind: bug
area: terminal / coder (runOneshotPty) / custom_scripts (scriptRunner)
mode: tauri
found: 2026-12-06
---

## Use case

An agent thread runs a terminal command (`executeAgentCommand` in `coderTerminalCoordinator.ts`), or a custom script is run through the script runner state (`scriptRunner.svelte.ts`), on Windows.

## Steps

1. Dev instance 2 (any build; seen on the QA-309 fix build and on main f18143a8), Terminal page open.
2. `CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25` (it imports the app's own modules in the page: no UI route reaches either path directly, see Notes).
   - Path 1 = what `scriptRunner.svelte.ts` `handleRun` does: `TerminalService.createProcess(tabId, { shell: 'bash', working_directory: '/home/tan' })`, subscribe, `sendInput('echo qa309-$((40+2))\n')`.
   - Path 2 = what `runOneshotPty` does for an agent command: `executeAgentCommand({ command: 'echo qa309-hello', terminalId: <oneshot tab> })`.

## Expected

The command starts, prints its output and finishes (or fails with an error).

## Actual

Both hang until the 25 s limit of the script; the command never runs and nothing is shown:

- Path 1: the only output received is `ESC[6n` (ConPTY's cursor-position query). The shell, `C:\Program Files\Git\bin\bash.exe`, sits at **1 thread, 25 handles, no child** (a healthy Git Bash is 4 threads, 90 handles and a child).
- Path 2: `executeAgentCommand` never resolves (the script printed `__TIMEOUT__` after 25 s and aborted it); the process is `powershell.exe` at **1 thread, 25 handles, no child**. `runOneshotPty` has no timeout of its own, so an agent tool call that lands here waits until the user cancels.

Cause, proven live: nothing answers the query. Sending the reply by hand to the stalled script-runner shell (`QA-309-live-noxterm-answer-unblocks.mjs`: `send_terminal_input` with `\x1b[1;1R` after 6 s) starts it within about 1 s (Git Bash 4 threads, 90 handles, 1 child) and the queued command prints `qa309-42`. This is the same stall as QA-309; the QA-309 fix only covers terminal tabs, because only an `XtermSession` answers the query (see `## Fix` > "Not covered" in QA-309). Also on the control build (no fix): same two hangs, same 1 thread / 25 handles, so the fix neither causes nor changes it.

## Notes

- `ScriptRunner` (`custom_scripts/components/ScriptRunner`) is exported from `custom_scripts/index.ts` but no route or component mounts it (grep), so path 1 is not reachable from a screen today; it breaks as soon as something mounts it. The coder oneshot path is reachable when an agent runs a command in a `oneshot` tab, or when the interactive tab's xterm is not mounted within `REF_WAIT_MS` (1500 ms) and the coordinator falls back to `runOneshotPty`.
- Not tested live: the stray `^[[1;1R` described in QA-309 `## Fix` (the oneshot's output is written into the coder tab's mounted xterm with `ref.write`, which would answer the query into the interactive shell). It needs a coder tab whose xterm is mounted while the oneshot runs, which the page driving above could not set up.
- Terminals created over RPC on the daemon (no webview) are in the same class; not tried.
- Design call, from QA-309 `## Fix`: answer `ESC[6n` with `ESC[1;1R` in the Rust reader thread and strip it from the stream the first time it appears, so no shell depends on a webview (loses the real cursor position that `INHERIT_CURSOR` exists for, so a tab's xterm would start at 1;1), or answer only for processes that have no xterm (for example a flag on `create_terminal_process` that the oneshot and script callers set), keeping the tab behaviour as is.

## Evidence

Script output (fix build):

```
1. script runner path: {"finished":false,"ms":20233,"out":"\u001b[6n"}
   OS view: pid 49784 bash.exe: 1 threads, 25 handles, 0 child(ren)
2. coder oneshot command: {"finished":false,"ms":20001,"result":"__TIMEOUT__"}
   process ... echo qa309-hello running | OS view: pid 39592 powershell.exe: 1 threads, 25 handles, 0 child(ren)
```

Control build: the same lines with pids 19484 and 15088. Answer test: `{"finishedBeforeReply":false,"finishedAfterReply":true,"msAfterReply":1053}`. No screenshot: the hang has no UI (that is part of the problem, QA-318 asks for a visible state).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25` and `CDP_PORT=9223 node .claude/qa/scripts/QA-309-live-noxterm-answer-unblocks.mjs`.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
