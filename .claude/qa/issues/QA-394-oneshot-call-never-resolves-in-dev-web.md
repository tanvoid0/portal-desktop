---
id: QA-394
title: 'The QA-322 oneshot call sometimes never resolves in dev:web'
status: fixed
severity: minor
kind: bug
area: terminal
mode: browser (dev:web)
found: 2026-12-19
---

## Use case

Run a one-shot command through the terminal oneshot call from the UI served by `pnpm dev:web`.

## Steps

1. `pnpm dev:web`, open the page that uses the oneshot call (see QA-322).
2. Run it several times.

## Expected

Every call resolves or fails with a shown error.

## Actual

Sometimes the call never resolves and the UI waits with no error. Seen by the batch 7 testers; not reproduced on a fixed recipe. Notes: `SEEN-terminal.md` in the batch 7 notes folder (`C:\Users\tanvo\AppData\Local\Temp\claude\qa-batch-7-notes\`).

## Evidence

Observation only. Next step: find a repeat recipe, then read the portal.jsonl log for the call (a failed call must be logged and shown, per the no-silent-failures rule).

## Fix

Cause NOT proven; the hang was not reproduced. `runOneshotPty` in `coderTerminalCoordinator.ts` only resolved on an `exit` event, with no timeout and no fallback, so a lost event (the HTTP event socket reconnecting) or a failed subscribe left it pending. Now it settles exactly once and unsubscribes; polls `get_process_exit_code` every 2 s (the backend keeps the code); three failed polls in a row, a rejected subscribe, or the 10-minute limit log, show a toast and return `Error: ...` to the agent. The limit does not stop the command: the message says it may still be running. Review finding fixed: the poll had no rejection handler. Tests: two new cases (lost exit event, timeout), 5 pass; `pnpm check` clean. Not seen live; a tester should run oneshot calls repeatedly in dev:web and say whether the hang still shows.

## Verification

2026-12-19, real Tauri window over CDP: `executeAgentCommand` called 8 times (5 echoes, `exit 0`, a failing command, a nonexistent command); all resolved, each in 2.7 to 20 s (slow, worth a look). The hang was never reproduced, so this is absence of a repro, not proof the cause is fixed. Stays `fixed`; reopen if the hang shows; notes: `qa-batch-12-notes\D.md`.
