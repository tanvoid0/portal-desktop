---
id: QA-376
title: 'Could not send the command toast has no reason after the shell exited'
status: verified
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11): reran the exited-shell scenario with `.claude/qa/scripts/QA-376-live-toast-reason-nohist.mjs` (same steps as `QA-337-live-send-after-exit.mjs` plus typed keys and a toast recorder; own Git Bash tab, HISTFILE unset first so `exit` does not write ~/.bash_history; the old script's `[data-sonner-toast]` selector matches nothing, the app's toasts are `[role=alert]` in the `Notifications` region, and error toasts stay until closed). Ran 3 times (the first two with my recorder not yet matching the toast markup; the screenshots show the toasts). Result: verified.
- Typed `exit` in the Terminal view: "Process exited with code: 0", no toast.
- (b) Sent `echo qa376-into-dead-shell` from the input bar: toast.error "Could not send the command" with the description "The shell in this tab has ended - open a new tab. (No stdin handle found for process)": it now says why and what to do. No History row for the command, 0 spinners. A second send gave the same toast (one per user action, expected).
- (a) Typed 15 keys (`qa376keystyped` + Enter) then 8 more (`morekeys`) into the exited shell in the Terminal view: exactly **one** toast for all 23 keys: "Could not send input to the terminal - The shell in this tab has ended - open a new tab. (No stdin handle found for process)"; nothing further after waiting 6 s more. Each key is still logged (25 console lines `Failed to send input: Error: No stdin handle found for process`, 23 keys + 2 commands), the toast is not.
- The console `[ERROR][ToastStore] Toast Error: Could not send the command {...}` line now carries the description.
Screenshots: `QA-376-after-send-into-exited-shell-toast-reason-3.png` (both toasts with the reason, no row for the dead-shell command), `QA-376-after-typed-keys-into-exited-shell-toast-3.png` (taken after the 15 keys). `-2` shots are the same view from the earlier run, where the recorder missed the toast text.
Seen, not filed (design as built): the persistent error toasts sit over the Blocks/AI/Notes/Launcher/History buttons while shown; they have to be closed by hand (hover shows the close button).
Cleanup: toasts closed, tab closed.
