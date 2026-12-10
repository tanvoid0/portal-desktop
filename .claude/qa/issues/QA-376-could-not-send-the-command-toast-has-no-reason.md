---
id: QA-376
title: 'Could not send the command toast has no reason after the shell exited'
status: fixed
severity: minor
kind: copy
area: terminal
mode: tauri
found: 2026-12-09
---

## Steps

Git Bash tab, Terminal view, type `exit`; switch to the blocks view and run any command from the input bar.

## Expected

The toast says why (the shell has ended) and what to do (open a new tab / restart the shell).

## Actual

The toast reads only "Could not send the command". `TerminalSession.svelte` calls `toast.error('Could not send the command', error)`; `$lib/utils/toast` only takes a string or options as the second argument, so an Error object is dropped (`[ERROR][ToastStore] Toast Error: Could not send the command {}` in the console) and the reason (`No stdin handle found for process`) is never shown. Other places do `toast.error('...', getErrorMessage(error, String(error)))`.

**Fix direction:** pass `getErrorMessage(error, String(error))`; better, map "No stdin handle" / exited process to plain words ("This shell has exited. Open a new tab.").

## Evidence

`.claude/qa/shots/QA-337-after-send-into-exited-shell-toast.png`; script `.claude/qa/scripts/QA-337-live-send-after-exit.mjs`.

## Fix

Cause: an Error object was passed where the toast helper takes a string or options, so the reason was dropped (`[ERROR][ToastStore] Toast Error: Could not send the command {}` in the console).

Change (commit 2e832b0b): `describeSendFailure` (`utils/sendFailure.ts`, + test) turns the failure into words and is used for the "Could not send the command" and "Could not send Ctrl+C" toasts. In round 2, typed keys into an exited shell toast once per process instead of failing silently.
Files: under `src/lib/domains/terminal/`: `utils/sendFailure.ts`, `components/core/TerminalSession.svelte`, `composables/useXtermSession.ts`.
Not yet re-checked live: rerun `QA-337-live-send-after-exit.mjs`; the toast should name the reason.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
