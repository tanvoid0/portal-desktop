---
id: QA-318
title: "Typing into a tab whose shell has exited is accepted: the History row stays pending forever and the only signal is a console error (no toast)"
status: verified
severity: minor
kind: bug
area: terminal (input bar, TerminalSession.svelte)
mode: tauri
found: 2026-12-05
---

## Use case

A shell ends (`exit`, or `false` in a bash started with `set -e` in its rc, found in QA-307/308 scenario B1) and the user keeps typing in the input bar of that tab.

## Steps

1. Terminal, New tab (PowerShell), History open. Run `exit`.
2. Type `echo after-exit` in the input bar and press Enter.

## Expected

The tab says the shell has exited (inline notice or toast) and the command is not recorded as running, or the shell is restarted.

## Actual

The command is accepted: a History row `echo after-exit` is added with the hourglass and never completes (`exit_code` null). Console: `Failed to send input: Error: No stdin handle found for process` (`terminalService.ts:65`, from `TerminalSession.svelte` `handleCommandSubmit`). No toast. The Terminal view only shows the earlier `Process exited with code: N`. The `catch` in `handleCommandSubmit` completes the block with exit code 1 but never tells the user and leaves the History entry added just before `running: true`. Same with Git Bash after `false` under `set -e` (B1: row `echo after-false` pending).

## Evidence

`.claude/qa/shots/QA-318-before-input-after-shell-exit.png`. Script output: `rows [["echo qa318-after-exit",null,0]]`, `console errors after typing: ["Failed to send input: Error: No stdin handle found for process"]`, `toasts visible: []`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-318.mjs`

## Fix

Root cause: `TerminalSession` did not know the shell had exited. `handleCommandSubmit` recorded the History row and the block, then the send failed with "No stdin handle found for process", and the `catch` only logged it, so the row stayed pending and the user got no signal.

Fix: `TerminalSession` takes the exit from `Terminal`'s `onExit`. A command typed after that is refused before anything is recorded, with a toast "The shell in this tab has exited (exit code N), so the command was not run", through a new helper in `sendFailure.ts`. No History row and no block is created for it.

Files: `src/lib/domains/terminal/components/core/TerminalSession.svelte`, `src/lib/domains/terminal/utils/sendFailure.ts` and `sendFailure.test.ts`. Commit e60fee17.

Checks: `npx vitest run src/lib/domains/terminal` 267 passed; eslint `--max-warnings 0`, prettier and `pnpm check` (0 errors, 0 warnings) clean. Live (`dev:web`, headless Edge): `exit`, then `echo after-exit` in the input bar gives the toast and no History row. Not run: the Tauri window, and Git Bash after `false` under `set -e` (the B1 variant), which takes the same path.

## Verification

Verified. # QA-318 Typing into a tab whose shell has exited is accepted, the row stays pending, only a console error

- Date: 2026-12-18
- Mode: dev:web (http://localhost:1420, daemon 18421) in headless Edge via Playwright. Not the Tauri window. Fix under test: e60fee17. Script: `q318_319.mjs` (first half) in the scratchpad `C:\Users\tanvo\AppData\Local\Temp\claude\s\086502835321\scratchpad`; it adapts the original steps (the old `QA-318.mjs` needs instance 2 and CDP).

## What I ran

New PowerShell tab, History open. Typed `exit` in the input bar (row `exit` recorded, check mark). Then typed `echo qa318-after-exit` and Enter. Then `echo qa318-again` and Enter.

## Results

- A toast appears: title "The shell has exited", description "The shell in this tab has exited (exit code 0), so the command was not run. Open a new tab to keep working." (error toast, top right).
- No History row for `echo qa318-after-exit` or `echo qa318-again`: the tab's rows stay at 1 (`exit`). Before the fix there was a row with exit code null that stayed pending.
- Blocks panel: only the `exit` block (check mark), no new block, 0 spinners on the page.
- The second attempt is refused the same way, no row.
- Before the fix the only signal was the console error `Failed to send input: Error: No stdin handle found for process` and no toast. Now the only console line is the app's own `[ERROR][ToastStore] Toast Error: The shell has exited ...` (the toast store logs every error toast, per the no-silent-failures rule), and the old `Failed to send input` error does not appear.
- Screenshot: `QA-318-after-type-after-exit.png` (toast showing, exit row and block settled, input bar still enabled).

## Residuals

- Not tested: typing after exit in the Terminal view (xterm) rather than the input bar; the Git Bash `set -e` variant of the shell ending (issue's QA-307/308 scenario B1); other shells (I used PowerShell only, as in the issue's steps).
- The input bar stays enabled after the shell exits (each Enter just toasts again). That is the chosen behaviour in the fix; mentioning it only in case the owner wants it disabled.

## Cleanup

Tab closed, shells I started killed by tab id; no leaks.
