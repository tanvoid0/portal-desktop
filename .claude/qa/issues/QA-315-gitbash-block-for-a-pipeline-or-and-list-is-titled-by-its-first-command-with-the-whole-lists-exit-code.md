---
id: QA-315
title: "Git Bash blocks for `a | b` and `a && b` are titled with the first command only: `true && false` shows a red `true` block, `ls | grep x` shows `ls` with grep's output"
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
