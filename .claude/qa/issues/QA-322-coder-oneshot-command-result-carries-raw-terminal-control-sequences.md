---
id: QA-322
title: The coder agent's oneshot terminal command returns its result with raw ConPTY control sequences in it
status: fixed
severity: minor
kind: bug
area: coder (coderTerminalCoordinator runOneshotPty)
mode: tauri
found: 2026-12-06
---

## Use case

An agent thread runs a terminal command in a `oneshot` coder tab (`executeAgentCommand` -> `runOneshotPty` in `coderTerminalCoordinator.ts`) and gets the command's output back as the tool result, which the agent (a model) reads. Reachable since QA-321: before it the call never finished.

## Steps

1. Dev instance 2 on the QA-321 fix build, Terminal page open.
2. `CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25` (path 2 = what `runOneshotPty` does for `echo qa309-hello`), or `CDP_PORT=9223 node .claude/qa/scripts/QA-321-live-coder-mounted.mjs` (same, with the coder tab's xterm mounted).
3. Read the `result` string the call resolves with.

## Expected

The command's output as text, for example `qa309-hello` (plus the exit line the app adds).

## Actual

The result is the raw PTY stream. Besides the text it carries ConPTY's start and end control sequences, the shell's window-title OSC and a cursor-show:

```
"\u001b[?9001h\u001b[?1004h\u001b[m\u001b]0;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\u0007\u001b[?25hqa309-hello\r\n\nProcess exited with code: 0\n\u001b[?9001l\u001b[?1004l"
```

About 100 characters of control bytes around a 11 character output, on every command, which the agent has to read past (and which `buffer.trim()` does not remove). The same stream is what the xterm turns into pixels, so nothing looks wrong on screen; only the text that is handed back to the agent (and `mirrorCommandOutput`) is affected. A command that prints colour adds its own SGR codes on top.

## Evidence

Console output of `QA-321.mjs`, path 2 (all three runs of 2026-12-06 have the same prefix and suffix), and of `QA-321-live-coder-mounted.mjs` (`executeAgentCommand: ... result=...`): `.claude/qa/scripts/QA-321-live-run-results-2026-12-06.txt`. No screenshot (the problem is in a returned string).

Where in the code: `runOneshotPty` appends every `output.content` to `buffer` and resolves with `buffer.trim()` (`src/lib/domains/coder/services/coderTerminalCoordinator.ts`, the `subscribeProcessOutput` callback); nothing strips CSI/OSC sequences. The interactive path (`runInInteractive`, `session.outputBuffer`) hands back the same kind of raw buffer; not looked at live.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25` (look at the `result` field of line 2).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->

## Fix note
runOneshotPty strips control sequences via stripTerminalControl; chunk test in cb7d559a (terminalText.test.ts passes).
