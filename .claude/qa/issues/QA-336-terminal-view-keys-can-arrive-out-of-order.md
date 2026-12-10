---
id: QA-336
title: "Keys typed in the Terminal view can reach the shell out of order, so a different command runs"
status: verified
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

2026-12-09, mode tauri (dev instance 2, CDP :9223), Git Bash tab, Terminal view.
Reran: typed 28 distinct lines `echo qa336-NN-<8 random chars>` one key at a time through CDP key events, then compared bash's own in-memory
history (`HISTFILE` unset so the owner's `~/.bash_history` is untouched; history written to a file and compared in node) and Portal's learned patterns
with the typed list, verbatim and in order.
- Under load: 11 node busy loops started by the test (machine CPU 80% before, 90-91% with them; the machine was at 75-100% from other programs all session), 10-30 ms per key. 28 of 28 ran exactly as typed, same order, 0 "command not found", all 28 learned verbatim, none learned that were not typed.
- Heavier run (22 busy loops, 15-40 ms per key): bash's history held 28 correct lines in order, but the numbers are not a clean comparison (CDP key events crawled, typing took 300 s) and the typed list was not kept; it is kept only as evidence for QA-375.
- No extra load: 5-15 ms per key, 28 of 28 verbatim and in order, learned verbatim.
Before the fix 3 of 28 lines arrived transposed; now 0 of 84 across the three full comparisons.
Result: holds. Honest caveat: load was induced and real, but the original failure was intermittent, so 0 of 84 is strong evidence, not proof.
Side effect seen: with keys now sent one at a time the screen can lag behind fast typing under load (filed separately as QA-375; not a reorder).
Screenshots: `QA-336-after-28-lines-load.png`, `QA-336-after-28-lines-noload.png`.
Recorded on the board from the qa-tester's report of the same day (QA loop 3); the board could not be written from that session group when the test ran.
