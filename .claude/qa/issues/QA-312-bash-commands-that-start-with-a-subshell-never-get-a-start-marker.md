---
id: QA-312
title: "Bash terminal: a command that starts with a subshell ( ... ) never gets a start marker, so its History row stays pending"
status: open
severity: major
kind: bug
area: terminal (shell integration, bash hooks)
mode: tauri
found: 2026-12-05
---

## Use case

In a Git Bash tab (or any bash tab with the Portal hooks), run `(cd x && make)` or `(false)`.

## Expected

The command's block and History row complete once with its exit code, like any other command.

## Actual

The bash DEBUG trap does not fire in the parent shell for a subshell compound command. `(false)` produces only an orphan end marker (`B;1`), and the shell-integration parser ignores an end with no open block, so the History row saved at submit stays pending. Brace groups and functions do report. Also: `exit` ends the shell with an open block and no end marker.

## Evidence

Review of the QA-307/308 fix against real Git Bash 5.2 and WSL bash (script run, not seen in the app).

Seen in the app by qa-tester 2026-12-05 (instance 2, build of commit 47b83108), which is why the severity is raised from minor to major: it is not only a pending row, a LATER command's result is written into the wrong row.

- Fresh Git Bash tab, input bar, History open: `(exit 3)`, `echo qa312-after-1`, `ls | grep x`, `false`. Stored rows: `(exit 3)` -> exit 0, 112 ms, output `g_privs.txt` (that is the output of `ls | grep x`), `ls | grep x` -> PENDING forever, the other two correct. Cause: the history store completes by exact text first, else the oldest pending row (`anyPending`); `ls | grep x` is reported by the shell as `ls`, no text matches, so it takes the stranded `(exit 3)` row. Any pipeline or `&&` command typed after a subshell hits this; plain commands match by text and are fine, so the subshell row itself just stays an hourglass (it is only given up after 10 minutes, and then saved without an exit code).
- The same happens for a function definition (`f() { echo f; }`): a bare `B;0`, no `A`/`C` (a function CALL does report). Direct check with the generated rcfile in Git Bash 5.2, one command per line: `(exit 3)` -> `B;3`, `(cd /tmp && true)` -> `B;0`, `f() {...}` -> `B;0`; `{ true; }`, `[[ ... ]]`, `x=5`, `if ...; fi`, `for ...`, `((...))` all report a start.
- The exit code is not lost in the shell (`133;B;3` is emitted); the app drops it because the parser treats an end with no open block as a prompt (`PromptDetected`).
- Shots: `.claude/qa/shots/QA-312-before-gitbash-subshell-shifts-history-2.png` (clean run above: `(exit 3)` shows a green check and `g_privs.txt`, `ls | grep x` shows the hourglass), `QA-312-before-gitbash-subshell-shifts-history.png` (earlier run with comment-tagged commands: `(exit 3)` stored as exit 1).
- Fix direction beyond the ones above: in `precmd`, if the once-per-prompt `ready` flag is still 1 (no DEBUG fired since the last prompt) but `$HISTCMD` advanced, emit `A`/`C` with the history text before `B`; an empty Enter does not advance `HISTCMD`, so it stays a plain prompt.

## Repro

manual - in a hooked bash tab run `(false)` and look at the block / History row. Scripted: `CDP_PORT=9223 node .claude/qa/scripts/QA-312-gitbash-subshell-command-shifts-history.mjs` (opens a Git Bash tab, runs the four commands above, prints the stored rows, closes the tab). Fix direction: arm the start from `PS0` (bash 4.4+) instead of, or as well as, the DEBUG trap, or synthesise a start when an end arrives with no open block.

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
