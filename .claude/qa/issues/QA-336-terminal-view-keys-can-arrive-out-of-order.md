---
id: QA-336
title: "Keys typed in the Terminal view can reach the shell out of order, so a different command runs"
status: fixed
severity: major
kind: bug
area: terminal
mode: tauri
found: 2026-12-07
---

## Use case

Type a command in the Terminal view and run it.

## Steps

1. Terminal > Git Bash tab > Terminal view.
2. With the machine busy (CPU about 90%), type lines at a normal fast pace (15-40 ms per key) and Enter, many times.

## Expected

The shell receives exactly what was typed.

## Actual

3 of 28 lines run that way arrived transposed and ran that way: `echo qa305-bash-typed` ran as `echo qa035-bash-typed`; ` echo qa305-bash-space-typed` as ` heco ...` ("command not found"); `echo ord-40-3-...` as `echo ord-4-0-3...` (also stored in learning activity). 30 lines typed without Enter arrived intact, so it is intermittent. Typing was synthetic (CDP key events, sent one after another).

## Evidence

`.claude/qa/shots/QA-336-before-fast-typing-scrambled.png` (line 3 of the screen).

Where (code reading): `useXtermSession.ts` `t.onData` fires one un-awaited `sendProcessInput` invoke per key; `send_terminal_input` calls run independently, nothing orders them. Fix direction: one send queue per process (chain the promises).

## Repro

manual - steps above

## Fix

Cause: every key was its own `send_terminal_input` invoke, started without waiting for the one before, and the backend runs each invoke on a task of its own, so under load two keys could reach the PTY writer in the other order. The Rust side cannot repair that (it has no sequence), so the order has to be kept before the call.

Change: `TerminalService.sendInput` (`terminalService.ts`) now sends through a per-process queue (`queueInput`): an input goes out once the one before it for that process has been answered, whether that one worked or not; each caller still gets its own result and error, and the queue entry is dropped when it drains. Every sender goes through `sendInput` (xterm keys and Ctrl+C, the command bar, `sendCommand`, the script runner), so one place covers them. No Rust change, no RPC change.

Test: `terminalService.test.ts`, "input sent to a process" (keys with uneven transit times arrive in typing order, a failed key does not stop the ones after it, one process does not wait for another, an idle queue sends at once). The order test failed before the change with `3, 5, 0`.

Checks: vitest `src/lib/domains/terminal` (187 passed), `pnpm check`, `pnpm lint`. Not run live: re-type the 28 lines under CPU load in a Git Bash Terminal view and compare what ran with what was typed (screen and learning activity).

## Verification

<!-- qa-tester -->
