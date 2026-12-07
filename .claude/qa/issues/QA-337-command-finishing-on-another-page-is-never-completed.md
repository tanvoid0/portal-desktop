---
id: QA-337
title: "A command that finishes while you are on another page is never completed, and the next typed command is recorded as it"
status: open
severity: major
kind: bug
area: terminal, learning
mode: tauri
found: 2026-12-07
---

## Use case

Start a long command, look at another page, come back and keep working.

## Steps

1. Terminal tab, input bar: `sleep 6; echo qa305-away-page`, Enter.
2. At once open another page (sidebar link, no reload), wait 9 s, come back.
3. Switch to Terminal view and type `echo qa305-typed-after-lost`, Enter.

## Expected

The first command is marked finished and learned; the typed one is recorded as itself.

## Actual

After step 2 its Command Block spins, its History row stays pending and nothing is learned (twice out of twice). After step 3 the OLD command is learned (activity row, "success") and its History row turns green with exit 0; the typed command appears nowhere in History or Learning. A background TAB is fine.

## Evidence

`.claude/qa/shots/QA-305-after-command-finished-while-away-is-not-learned.png` (spinning block, pending row).

Where (code reading): `TerminalSession.svelte` registers `onCommandCompleted` in `onMount` and drops it on leaving the page (the block never completes either, so the report itself seems to be lost); `commandHistoryStore.recordCompleted(..., { anyPending: true })` then gives the next report to the oldest pending row.

## Repro

manual - steps above

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
