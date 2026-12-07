---
id: QA-315
title: "Git Bash blocks for `a | b` and `a && b` are titled with the first command only: `true && false` shows a red `true` block, `ls | grep x` shows `ls` with grep's output"
status: verified
severity: minor
kind: ux
area: terminal (blocks view, bash hook reports $BASH_COMMAND)
mode: tauri
found: 2026-12-05
---

## Use case

Run a pipeline or an `&&` list in a Git Bash tab and read the Command Blocks.

## Steps

1. Git Bash tab, input bar: `ls | grep x`, `true && false`, `true | false`.
2. Look at the three blocks.

## Expected

The block title is the command the user typed (as the History row keeps it), so the title, the output and the exit badge describe the same thing.

## Actual

The bash hook reports `$BASH_COMMAND` of the first simple command after the prompt, so: `ls | grep x` -> block `ls` showing only grep's output (`g_privs.txt`); `true && false` -> block `true` with a red `exit 1` badge; `true | false` -> block `true`, red `exit 1`. A reader sees "true failed". History rows keep the typed text, so the two panels disagree. The fix's author lists this as a known cosmetic limit; it reads as wrong, not cosmetic, next to a red badge. Also feeds QA-312's mis-attribution (the reported text never matches the typed text, so the completion falls back to "oldest pending").

## Evidence

`.claude/qa/shots/QA-307-after-gitbash-exit-codes-history-2.png` (blocks `true` / exit 1 / 100 ms for `true | false`, `ls` with `g_privs.txt`), `.claude/qa/shots/QA-308-after-gitbash-history-completed-2.png`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-verify-gitbash-exit-codes-and-rows.mjs new` (leaves the tab open; compare the Blocks titles with the History rows).

## Fix

Fixed by the QA-312 change, no separate code. Root cause: the bash DEBUG trap reported `$BASH_COMMAND` of the first simple command after the prompt, so `ls | grep x` was titled `ls` and `true && false` was titled `true` (red badge on `true`), and the title never matched the History row text. Now the command is named from what the user typed (`history 1`, read when the entry is newer than the prompt, first line only), so a pipeline or `&&` list is titled by the whole line and the completion text matches the History row exactly; `$BASH_COMMAND` is only the fallback when history did not keep the line (HISTCONTROL ignorespace/ignoredups, history off). Files: `src-tauri/portal-core/src/domains/terminal/manager.rs` (`BASH_OSC133_HOOKS`, see QA-312's Fix).

Checks: `bash_hooks_report_each_command_once_with_its_real_exit_status` (real Git Bash through the parser: `true | false` -> block `true | false` exit 1, `true && false` -> block `true && false` exit 1), `bash_hooks_name_a_command_by_what_was_typed_only_when_history_kept_it`, and the ConPTY test `git_bash_tab_reports_each_command_with_its_exit_status` (`ls | grep zzz-no-such-file` is titled in full). The exit code is still the whole list's (that is what the shell returns); only the title was wrong.

## Verification

2026-12-07, mode tauri, throwaway dev instance 2 (empty DB, CDP 9223, daemon 18422), build of main b3a83b21 (code de8eb46b plus another session's uncommitted transcripts.rs/lib.rs), real keystrokes over CDP. **Result: verified.**

`ls | grep x`, `true && false`, `true | false` carry the full typed line in Blocks and History.

Shot: `.claude/qa/shots/QA-312-after-gitbash-sequence.png`
