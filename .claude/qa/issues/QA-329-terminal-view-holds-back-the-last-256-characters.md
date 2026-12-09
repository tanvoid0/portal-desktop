---
id: QA-329
title: "Terminal view holds back the last 256 characters until the shell prints again"
status: fixed
severity: major
kind: bug
area: terminal
mode: tauri
found: 2026-12-07
---

## Use case

Read a command's output in the Terminal view.

## Steps

1. In a Git Bash, pwsh or Windows PowerShell tab, Terminal view, print 60 lines.
2. Wait 8 s.

## Expected

All 60 lines and the next prompt are shown.

## Actual

In all three shells the view stops at line 41 or 44 with no prompt.

## Evidence

`.claude/qa/shots/QA-329-before-view-holds-back-tail-gitbash.png`, `.claude/qa/shots/QA-329-before-view-holds-back-tail-powershellcore.png`, `.claude/qa/shots/QA-329-before-view-holds-back-tail-windowspowershell.png`

Where (confirmed by code reading): `src/lib/domains/terminal/utils/osc8.ts` `injectOsc8Links` keeps a tail; `composables/useXtermSession.ts:262-276` flushes it only on `exit`, with no timed flush.

## Repro

manual - steps above

## Fix

Cause: `injectOsc8Links` keeps the last 256 characters of every chunk back so a path split across two chunks can still be linked, and `XtermSession.handleOutput` wrote that tail only on `exit` or when more output arrived. Once the shell went quiet the last 256 characters, prompt included, stayed unseen (a chunk after a long burst is held back again, so typing echo lagged too).

Change: `useXtermSession.ts` arms a short idle timer (`OSC8_IDLE_FLUSH_MS`, 50 ms) after each chunk that leaves something held back; when it fires the tail is linkified and written. Exit still flushes at once, and `destroy()` clears the timer. A path that continues within 50 ms is still one link; short output with nothing held is written at once as before.

Test: `useXtermSession.test.ts`, "output held back while looking for file paths" (60 lines plus prompt reach the terminal once quiet, a short chunk is immediate, a held tail is written once, a split path stays one link, nothing is written after close). Failed before the change with only the first 54 of 310 characters shown.

Known gap, left alone: the timed flush linkifies whatever is held, so if the held stretch ends inside an OSC window title that has not got its terminator yet (`ESC ] 0 ; C:\...` and the BEL arrives later), a path in it gets an OSC 8 link injected, and the BEL that ends the link ends the title early. The exit flush already had this; the idle flush makes it a little more likely when a title is split across more than 50 ms.

Checks: vitest `src/lib/domains/terminal` (187 passed), `pnpm check`, `pnpm lint`. Not run live: re-check 60 lines in Git Bash, pwsh and Windows PowerShell show all lines and the next prompt within about a second, and that typing at a fresh prompt echoes at once.

## Verification

<!-- qa-tester -->
