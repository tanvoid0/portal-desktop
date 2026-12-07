---
id: QA-312
title: "Bash terminal: a command that starts with a subshell ( ... ) never gets a start marker, so its History row stays pending"
status: verified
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

Root cause: bash fires the DEBUG trap only for simple commands (and `for`, `case`, `[[`, `((` ...). A subshell `( ... )` and a function definition are compound commands the trap does not fire for in the parent shell, so the old hooks never printed the start (`A`) for them. Only the prompt's `B` came out; the parser ignores an end with no open block, so the History row stayed pending and the next row that was reported with text that matched nothing (a pipeline: `ls | grep x` is reported as `ls`) took the oldest pending row (`anyPending`): that is the shift in the evidence. `exit` ended the shell with the block open because nothing runs after it.

Fix (`src-tauri/portal-core/src/domains/terminal/manager.rs`, `BASH_OSC133_HOOKS`, doc comment above it has the design):
- The block is opened from `PS0` (bash 4.4+), which bash expands once for every line it runs, whatever the line is. PS0 runs no command (a command substitution would fork, about 35 ms in Git Bash here, and could not set a variable): it prints `A;${PWD}` and `${__portal_osc133_open=}` marks the block open in the shell itself. The ST terminator and ESC bytes come from `printf -v` variables (a `\` before `${` escapes the `$`, and `$'\e'` in a command word shows up as a real ESC in `$BASH_COMMAND`, which a user DEBUG trap that prints it would turn into a forged marker).
- The DEBUG trap now only names the command (`C`). Older bash, `shopt -u promptvars`, or a PS0 replaced after the rc ran (`arm` checks each prompt and takes our PS0 out when promptvars goes off) keep the old way: the trap opens the block. `__portal_osc133_legacy=1` in the user's rc forces that path (test seam).
- When the prompt returns and the trap never fired (subshell, function definition), `precmd` names the command from history and then closes the block with `B`. With PS0 the subshell's own output is inside its block.
- An EXIT trap closes the block of a command that ends the shell (`exit 3`) with the shell's status; the user's own EXIT trap is chained first and still sees `$?`.
- The command name is what was typed, from `history 1` read through a scratch file `<rcfile>.hist` (no fork), only when the entry is newer than the prompt (HISTCONTROL ignorespace/ignoredups, `set +o history`, HISTTIMEFORMAT and noclobber are handled), first line only; otherwise `$BASH_COMMAND`. `remove_temp_rc` also deletes `<rcfile>.hist`.
- `shell_integration.rs`: the parser classified a marker by `contains("133;A")` etc., so a typed `echo 133;B` ended a block. It now reads the kind from the marker's own start.

Checks: `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml domains::terminal`: 76 passed, 0 failed, 17 ignored (real Git Bash 5.2 driven through its generated rcfile and the real parser: subshell, function definition and call, `exit 5`, pipeline, `&&`, comment and empty lines, the forced pre-4.4 path, HISTCONTROL=ignoreboth + HISTTIMEFORMAT, history off, noclobber, BASH_REMATCH, here-doc, Ctrl-D, user DEBUG and EXIT traps, string and array PROMPT_COMMAND, a PS0 replaced later, promptvars off later, set -eu, extdebug). Real ConPTY (`-- --ignored --test-threads=1`): `hooked_tab_tests::git_bash_tab_reports_subshells_function_definitions_and_exit` passes (7 commands reported once each with the right code, the subshell's output inside its block), and `git_bash_tab_tests` (Git Bash tab, QA-309/321 cursor-reply tests) all pass. Reviewed by the `reviewer` agent; its findings (stale name with history off, promptvars off at runtime, user EXIT trap seeing `$?`=0, noclobber, BASH_REMATCH, Ctrl-D, here-doc titles) are fixed and each has a test. Also fixes QA-315. Side effects: a `$(__git_ps1)` firing under extdebug no longer opens a phantom block in PS0 mode (QA-316, not verified live); a bash `exit` block now completes (QA-313 for bash only: the other shells are untouched).

Follow-up after an independent review (later commits on the same branch):
- PS0 prints its start only while `__portal_osc133_ready` is set, which only `arm` sets. Before, a PROMPT_COMMAND assigned after load (`source ~/.bashrc`) dropped our entries and every later command got a start with no end (a spinner each). Now nothing after it is reported; the line that assigned it still stays open until the shell exits, as before this branch.
- With stderr (where PS0 is printed) no longer going where stdout does (`2>/dev/null`, a stderr colouring filter), `arm` takes PS0 out and the DEBUG trap opens the blocks again.
- No unset variable is read under `set -u` when the history scratch file cannot be written.
- The scratch file `<rcfile>.hist` is created by the app (mode 0600 on unix) and emptied after each read, so a command line does not stay on disk. The mode assertion is unix-only and has not run on this Windows machine. The stderr case is a real-ConPTY test, `git_bash_tab_keeps_reporting_when_stderr_is_redirected`.
- The QA-312 bash test leaves its comment line out below bash 4.4.


Needs a live run (tester): see the hand-off note; summary: in a Git Bash tab type `(exit 3)`, `echo qa312-after-1`, `ls | grep x`, `false`, `f() { echo f; }`, `f`, `(echo out; exit 2)`, then `exit 5`: every row of History completes once with the right code, blocks are titled with what was typed, `out` is inside its block.

## Verification

2026-12-07, mode tauri, throwaway dev instance 2 (empty DB, CDP 9223, daemon 18422), build of main b3a83b21 (code de8eb46b plus another session's uncommitted transcripts.rs/lib.rs), real keystrokes over CDP. **Result: verified.**

Git Bash tab, input bar: `(exit 3)`=3, `echo`=0, `ls | grep x`=0, `false`=1, `f() { echo f; }`=0, `f`=0, `(echo out-312; exit 2)`=2 with out-312 in its block, `true && false`=1, `true | false`=1. Each once, in order, no spinners. `exit 5` completes block and row with 5. extdebug (throwaway HOME): 12 typed, 12 rows and blocks, no `__git_ps1`. `exec 2>/dev/null`: `false`=1, `(exit 3)`=3, all 8 rows right (limit: a later subshell's output is missing from its block). `PROMPT_COMMAND=:`: no new blocks or spinners; that line's block spins (documented); limits: the two later History rows stay pending, and on `exit` the assignment is recorded as exit 1.

Shots: `.claude/qa/shots/QA-312-after-gitbash-sequence.png`, `.claude/qa/shots/QA-312-after-gitbash-exit-5.png`, `.claude/qa/shots/QA-312-after-gitbash-stderr-redirected.png`, `.claude/qa/shots/QA-312-after-gitbash-prompt-command-replaced.png`
