---
id: QA-375
title: 'Terminal view echo lags behind fast typing under CPU load now that keys are sent one at a time'
status: fixed
severity: minor
kind: perf
area: terminal
mode: tauri
found: 2026-12-09
---

## Use case

Type a command at a normal fast pace in the Terminal view while the machine is busy.

## Steps

Git Bash tab, Terminal view. Start CPU load (11-22 `node -e "while(true){}"`), type 28 `echo` lines at 10-30 ms per key (`.claude/qa/scripts/QA-336-live-order-under-load.mjs load 10 30 28 11`).

## Expected

The screen keeps up with the keys, as it does when idle.

## Actual

With no extra load the last line was on screen 309 ms after the last key. With 11 busy loops (CPU 91%) it was on screen 5.2 s after the last key was sent. With 22 loops on a machine already at 100% the shell was still working through the typed lines minutes after typing stopped and the loops were killed (line 14, then 15, then 16 at about one line per 8-10 s; it drained when the machine's load dropped). Keys arrive in the right order (QA-336 holds), they just arrive late.

**Cause (likely, from code and a measurement):** `TerminalService.queueInput` (`terminalService.ts`) starts each `send_terminal_input` only after the previous one is answered, so throughput is one key per round trip. Measured in the app at 90-100% CPU: a harmless invoke took 8-106 ms (mean 48 ms) one after another, 15 in parallel took 98 ms in all, so a serialised chain tops out near 20 keys/s here, and fast typing builds a backlog that grows for as long as typing is faster than that.

**Fix direction:** keep the order but coalesce: while one send is in flight, collect later inputs for that process into one string and send them as a single call when it returns (order preserved, one round trip per batch).

**Caveat:** only shows under heavy load; the owner's machine sits at 75-100% CPU much of the time, which is why it was easy to hit. Not a reorder, so QA-336 itself holds.

## Evidence

The figures above; screenshot `.claude/qa/shots/QA-336-after-28-lines-load.png`; script `.claude/qa/scripts/QA-336-live-order-under-load.mjs` (the round-trip timing helper `rtt.mjs` stayed in the QA loop 3 notes folder).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-336-live-order-under-load.mjs load 10 30 28 11` (prints "last typed line was echoed/run on screen N ms after the last key was sent").

## Fix

Cause: `TerminalService.queueInput` started each `send_terminal_input` only after the previous one was answered, so throughput was one key per round trip; under load a backlog grew for as long as typing outpaced it.

Change (commit 2e832b0b): typed keys queued behind an in-flight send for the same process are coalesced into one ordered call (`sendInput(..., { coalesce: true })`, passed only from the xterm `onData` handler). Command bar sends, Ctrl+C and the script runner stay separate writes, so order is kept and one round trip carries a batch.
Files: under `src/lib/domains/terminal/`: `services/terminalService.ts` (+ test), `composables/useXtermSession.ts` (+ test).
Not yet re-checked live: rerun `CDP_PORT=9223 node .claude/qa/scripts/QA-336-live-order-under-load.mjs load 10 30 28 11`; the last line should be on screen well under a second after the last key, and QA-336 must still show 0 transposed lines.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
