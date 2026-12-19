---
id: QA-394
title: 'The QA-322 oneshot call sometimes never resolves in dev:web'
status: open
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

<!-- coder -->

## Verification

<!-- tester -->
