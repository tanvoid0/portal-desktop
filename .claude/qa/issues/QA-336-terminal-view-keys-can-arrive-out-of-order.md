---
id: QA-336
title: "Keys typed in the Terminal view can reach the shell out of order, so a different command runs"
status: open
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

<!-- coder -->

## Verification

<!-- qa-tester -->
