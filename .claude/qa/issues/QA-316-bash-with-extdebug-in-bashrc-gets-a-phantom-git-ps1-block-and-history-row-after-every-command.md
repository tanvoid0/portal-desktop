---
id: QA-316
title: "Git Bash with `shopt -s extdebug` in ~/.bashrc: every command is followed by a phantom `__git_ps1` block and History row (half the rows are fake)"
status: verified
severity: minor
kind: bug
area: terminal (bash shell integration, Rust manager.rs)
mode: tauri
found: 2026-12-05
---

## Use case

A Git Bash user whose `~/.bashrc` sets `shopt -s extdebug` (bashdb, some debugging and "preexec" setups do) opens a Git Bash tab and runs commands, then reads the Blocks panel and History. Found while verifying the QA-307/308 round-2 build (branch `fix/qa-307-308-bash-shell-hooks`, commit 4c615fea), reviewer scenario B2.

## Steps

1. Throwaway home: a folder with a `.bashrc` that holds `shopt -s extdebug` and an alias. Start instance 2 with the env var `HOME=<that folder>` (Git Bash derives its home from HOME; the real `~/.bashrc` is not touched).
2. Terminal, profile "Git Bash", New tab, History panel open.
3. Type `echo a | cat`, `true && echo X`, `false` in the input bar.

## Expected

Three blocks and three History rows: `echo a | cat` 0, `true && echo X` 0, `false` 1 (what the round-2 fix is meant to give: before it, extdebug skipped every command).

## Actual

The three commands run and are reported with the right exit codes, but Git Bash's own prompt function shows up as a command after each one: stored rows `echo..`, `__git_ps1`, `echo..|cat`, `__git_ps1`, `false` (1), `__git_ps1` (1) = 6 rows for 3 commands, and the Blocks panel counts 10 total (blocks titled `__git_ps1`, some with a spinner that never ends, their output is the prompt text `tanvo@Zenbook MINGW64 ... $`). Without extdebug (default Git Bash) the same commands give exactly 3 rows (checked: `QA-307-308-verify-gitbash-exit-codes-and-rows.mjs`, 9 typed = 9 rows).

Cause (code reading, matches what was seen): Git Bash's default `PS1` contains `$(__git_ps1)`. Under `extdebug` bash runs the DEBUG trap inside functions and command substitutions too. The hook arms (`__portal_osc133_ready=1`) as the last PROMPT_COMMAND entry, and `__portal_osc133_preexec` only skips functions named `__portal_osc133_*` (FUNCNAME check), so the first DEBUG firing is `__git_ps1` while the prompt is being drawn: it is reported as a command start. Fix direction: ignore DEBUG firings that happen while the prompt is rendered (e.g. clear/guard `ready` until PROMPT_COMMAND is done and the prompt printed, or ignore firings whose `BASH_SUBSHELL`/`FUNCNAME` is non-empty), not just our own functions. Also `set -T` (functrace) users probably see the same; not tested.

## Evidence

`.claude/qa/shots/QA-316-before-extdebug-phantom-git-ps1-rows.png` (History: alternating real and `__git_ps1` rows). Earlier run of the same scenario: `.claude/qa/shots/QA-307-308-pass2-after-throwaway-b2-blocks.png` (17 blocks for 5 typed commands, spinning `__git_ps1` blocks). Terminal view is normal.

## Repro

`HOME=<dir with .bashrc "shopt -s extdebug">` for instance 2, then `CDP_PORT=9223 node .claude/qa/scripts/QA-316.mjs` (prints `typed 3 commands -> 6 History rows, 3 of them "__git_ps1"`). Same flow with a scenario runner: `QA-307-308-pass2-throwaway-home.mjs b2 <home>`.

## Fix

Root cause: with extdebug the DEBUG trap is also inherited by the command substitutions of the prompt (`$(__git_ps1)` in Git Bash's PS1). The trap printed its A/C markers inside the substitution, so they ended up in the prompt text and were read as a command the user ran. On current main the PS0 path (QA-312, 957574b3) already ignores a firing before the command line announced itself: a live Git Bash tab with `shopt -s extdebug` typed in gives 4 rows for 4 commands, no `__git_ps1` rows, 4 distinct blocks (not reproducible there any more). The trap-only path (bash before 4.4, stderr redirected, PS0 replaced) still leaked: a unit test with `PS1='$(fn) $(echo plain) $ '` under extdebug failed there with 12 started blocks for 4 commands.

Fix: `__portal_osc133_preexec` returns at once when `BASH_SUBSHELL` is not 0 (prompt substitutions run at 1; a pipeline stage or `&&` operand runs at 0, probed). A subshell the user typed, `( ... )`, is named by the precmd as before (QA-312 tests unchanged).

Files: `src-tauri/portal-core/src/domains/terminal/manager.rs` (hook script, its doc comment, test `bash_hooks_ignore_the_prompt_own_commands_under_extdebug` for PS0 and trap-only). Commit f9f8b508.

Checks: `cargo test --lib domains::terminal::manager` 60 passed; `cargo clippy --all-targets -- -D warnings` in portal-core clean; live: dev:web Git Bash tab, `shopt -s extdebug`, 3 commands, 0 phantom rows. Could not run the original script (it needs instance 2 with a throwaway HOME); used the same flow in the dev instance with extdebug typed into the tab.

Review residuals (a reviewer replayed the committed rc script on Git Bash 5.2 before and after the guard; no high or medium findings):

- Pipelines, `&&` lists, a typed `$(...)`, functions and `bash -c` fire at `BASH_SUBSHELL=0` or not at all, so the guard does not hide them; exit codes are unchanged because the precmd captures `$?` first.
- A typed `( ... )` under extdebug on the trap-only path (bash before 4.4, or stderr redirected) now emits its output before the start marker. That matches non-extdebug behaviour; before the guard the output stayed in the block but a duplicate start and end pair made a phantom block.
- Test gap: the `legacy=false` half of `bash_hooks_ignore_the_prompt_own_commands_under_extdebug` also passes without the guard (the PS0 path already ignored those firings); only `legacy=true` fails without it, and the test never types a subshell under extdebug.
- `manager.rs`: the added lines are CRLF; six older LF-only lines (52 to 57) come from 7c792a1b.

## Verification

Verified. # QA-316 Git Bash with extdebug gets a phantom `__git_ps1` block and History row after every command

- Date: 2026-12-18
- Mode: dev:web (http://localhost:1420, daemon 18421) in headless Edge via Playwright. Not the Tauri window. Fix under test: f9f8b508. The original repro needs instance 2 with a throwaway HOME and CDP, so I used the coder's route: `shopt -s extdebug` typed into the tab. Script: `q316.mjs` (and `q316n.mjs`, the no-extdebug control) in the scratchpad `C:\Users\tanvo\AppData\Local\Temp\claude\s\086502835321\scratchpad`.

## What I ran

Git Bash tab (default Git Bash PS1 with `$(__git_ps1)`), History open. Typed in the input bar: `shopt -s extdebug`, then `echo qa316-1`, `echo qa316-2 | cat`, `false # qa316-3`, `(cd /tmp; ls | head -3)`, `echo a | cat`.

Result with extdebug on:
- 6 commands typed -> exactly 6 stored History rows: shopt 0, echo 0, pipe 0, `false` 1, subshell 0 (output = the 3 `/tmp` entries), `echo a | cat` 0.
- Phantom `__git_ps1` rows: 0. Rows whose output holds prompt text (`tanvo@`/`MINGW64`): 0. Before the fix: 6 rows for 3 commands with `__git_ps1` rows.
- Blocks panel: 6 total, 0 spinning blocks (the 12 titles the script counted are the main list plus the side panel, 6 distinct).
- The typed subshell `(cd /tmp; ls | head -3)` is one block with its output, exit 0 (QA-312 behaviour intact). The pipe is one block.
- Console errors: none.

Control, same commands without extdebug: 5 commands -> 5 rows, 0 phantom, 0 spinners.

Screenshots: `QA-316-after-extdebug-gitbash-history.png`, `QA-316-after-no-extdebug-gitbash-history.png`.

## Residuals

- Not tested: the real `~/.bashrc` with extdebug set at shell start (only typed into a running tab); `set -T` (functrace); bash before 4.4 / trap-only path (covered only by the coder's unit test).
- Transient dev-app gate dialog (see QA-311 notes) interfered with some runs; the scripts wait it out.

## Cleanup

Tab closed, shells I started killed by tab id; no leaks.
