---
id: QA-307
title: "Bash terminal: the shell-integration hook always reports exit code 0, so every bash command in history and blocks reads as succeeded"
status: verified
severity: minor
kind: bug
area: terminal (shell integration, Rust)
mode: tauri
found: 2026-12-05
---

## Use case

Run a failing command in a Portal Terminal tab that uses bash, then look at the command block or the History panel.

## Expected

A failing command shows its real non-zero exit code.

## Actual

The bash hook's precmd in `src-tauri/src/domains/terminal/manager.rs` (~lines 339-342) sets `__portal_osc133_suppress=1` before `local st=$?`, so `$?` is the exit status of that assignment (0), not of the user's command. Every bash command is reported with exit code 0. Learning's `success` reads the process exit code, not this one, so learning is unaffected.

## Evidence

Found by code reading during the review of the QA-304/306 fix. Not seen live (PowerShell and pwsh were the shells tested).

## Repro

manual - in a bash tab run `false`, then look at its block or the History panel: expected exit 1, shows 0. Fix direction: capture `$?` into a local first, before any other statement in precmd.

## Fix

Root cause: as filed. The bash precmd set `__portal_osc133_suppress=1` before `local st=$?`, so `$?` was that assignment's status (0).

Fix: `local st=$?` is now the first statement of `__portal_osc133_precmd`. The `suppress` flag is gone (see QA-308: it is replaced by a once-per-prompt `ready` flag that the same function sets last). The hook script moved from an inline string to `BASH_OSC133_HOOKS` / `bash_osc133_rcfile()` so it can be tested.

Checked on a real bash (Git Bash 5.2.26, interactive, the generated rcfile): `false` reports `133;B;1`, `true` 0, `true | false` 1, `true && false` 1; the DEBUG trap does not disturb `$?` on the way to PROMPT_COMMAND. The old script, same input, reports `B;0` for `false`.

Files: `src-tauri/portal-core/src/domains/terminal/manager.rs` (the only copy; `src-tauri/src/domains/terminal/` has no hook code).

Tests: `precmd_reads_the_exit_status_before_anything_else` (script text) and `bash_hooks_report_each_command_once_with_its_real_exit_status` (runs bash with the generated rcfile and feeds its output to the real `ShellIntegrationParser`; skips if no bash). `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml terminal`: 14 passed (13 + the ignored live Git Bash test, run with `--include-ignored`). `cargo check` in src-tauri: ok, no new warnings in terminal/. `cargo clippy` on portal-core: no new warnings in terminal/.

Also fixes QA-308 (same change set). Worktree `D:/projects/portal-desktop-qa-bash`, branch `fix/qa-307-308-bash-shell-hooks`, UNCOMMITTED.

Round 2 (review of 47b83108, uncommitted on top of it): the precmd still reads `$?` first, and now also hands that status on (`return "$st"`, except under errexit) so the user's own PROMPT_COMMAND entries see the real `$?`; the status capture is the first PROMPT_COMMAND entry for both string and array forms. A user `PROMPT_COMMAND` is no longer replaced (the earlier "not changed" note is obsolete). New real-bash tests: string `PROMPT_COMMAND='echo "user:$?"'` sees `user:1` after `false`; array form (bash 5.1+) keeps all entries. Checked on Git Bash 5.2.26 and WSL Ubuntu bash 5.2.21. Files: `manager.rs` only.

## Verification

2026-12-05, mode tauri (instance 2: debug exe built from worktree `D:/projects/portal-desktop-qa-bash`, branch `fix/qa-307-308-bash-shell-hooks`, commit 47b83108; vite from the main checkout; rpc 18422, CDP 9223; the release and 18420 not touched).

Ran `node .claude/qa/scripts/QA-307-308-verify-gitbash-exit-codes-and-rows.mjs new` (a fresh Git Bash tab, 9 commands typed in the input bar, History panel open, then a page reload). Result PASS, every command one stored row with the real exit status, duration and output:

- `false` 1, `true` 0, `true && false` 1, `true | false` 1 (the block shows `exit 1`), `bash -c 'exit 3'` 3, `ls /qa-307-nonexistent 2>/dev/null` 2, `sleep 3` 0 (3085 ms), `echo` 0 with its output. Blocks view and History rows agree (red `exit N` badges), UI rows == rpc rows (9 == 9) after the reload, no pending rows.
- Also typed straight into the terminal view: `sleep 30` interrupted with Ctrl+C stores exit 130.
- Before the fix the same commands all stored 0 (see Actual).

Not as the issue's case list expected: `(exit 3)` does not show 3. The hook itself is right (run directly in Git Bash 5.2 with the generated rcfile it prints `133;B;3`), but bash does not fire the DEBUG trap for a `( ... )` subshell, so no start marker exists and the app drops the orphan end. That is QA-312 (already on the board, same cause), not this issue's root cause (`$?` read first), so QA-307 is closed. Evidence for QA-312 added there.

Shots: `.claude/qa/shots/QA-307-after-gitbash-exit-codes-history-2.png` (blocks with exit 1/2/3 badges, History rows), `QA-307-after-gitbash-exit-codes-history.png` (first run, includes the `(exit 3)` mis-attribution).


## Verification (2026-12-05, second pass)

Mode tauri, instance 2 (debug exe `D:/build/cargo/portal-desktop/debug/portal_desktop.exe` mtime 01:29, branch `fix/qa-307-308-bash-shell-hooks` head 4c615fea; vite from the main checkout; rpc 18422, CDP 9223; the release and 18420 not touched). The app was started from a scrubbed environment (no `MSYSTEM`/`HOME`/`MSYS` leaked from my own shell) with PATH put in the order System32 first, so `bash.exe` on PATH is WSL's `C:\Windows\System32\bash.exe`.

- `QA-307-308-verify-gitbash-exit-codes-and-rows.mjs new` on a new Git Bash tab: PASS. `false` 1, `true` 0, `true && false` 1, `true | false` 1, `bash -c 'exit 3'` 3, `ls /qa-307-nonexistent` 2, `sleep 3` 0 (3087 ms), `echo` 0 with output; one stored row per typed command, UI rows == rpc rows (9 == 9) after a reload, none pending. Shot `.claude/qa/shots/QA-307-after-gitbash-exit-codes-history-4.png`. Ctrl+C on `sleep 30` stores 130.
- Round-2 scenarios with a throwaway HOME (`.bashrc` under the scratchpad, instance 2 launched with `HOME=...`; the real `~/.bashrc` untouched):
  - B1 `set -eu` + alias: tab starts, first prompt, alias works, `echo hi` reported 0 with output. `false` ends the shell with `Process exited with code: 1` (what plain bash does under `set -e`; the user's own setting), the `false` row records 1. The shell no longer dies at startup or on the hook. Shot `QA-307-308-pass2-after-throwaway-b1-blocks.png`. Follow-on: typing into the dead tab, see QA-318.
  - B2 `shopt -s extdebug` + alias: `echo a | cat`, `true && echo X`, `false` (1), `echo after-false`, `exit` all run and are reported with the right exit codes (before the fix every command was skipped). New defect next to it: a phantom `__git_ps1` block and History row after every command, QA-316. Shot `QA-307-308-pass2-after-throwaway-b2-blocks.png`.
  - B3 array `PROMPT_COMMAND=(myhook "history -a")` + user `trap ... DEBUG` + alias: blocks are labelled by the typed command (`echo b3-one`, `false` with `exit 1`, `echo b3-three`; the pipeline/`&&` ones by their first command, QA-315) and never `history -a`; exit codes right. The user's `myhook` ran once per prompt (3 commands typed in the Terminal view: hook.log +3) and the user's DEBUG trap still logged the typed commands (`echo b3-one`, `false`, `echo b3-three` in dbg.log) next to ours. Shot `QA-307-308-pass2-after-throwaway-b3-blocks.png`.
- Neighbours: PowerShell tab 1, a second PowerShell tab and the "Command Prompt" profile (really PowerShell, QA-317) give one row per command with exit code, duration, output, counts == rpc after reload (`QA-304-verify-one-row-per-command-all-shells.mjs` PASS); close-tab deletes only its own rows (`QA-304-verify-close-tab-only-own-rows.mjs` PASS); Windows PowerShell and "Developer PowerShell for VS 18" tabs complete commands; PowerShell Core is the same dead tab as QA-314 (rows pending, prompt repeats), no worse.

Result: verified.
