---
id: QA-198
title: Terminal turns never reach a Claude Code thread that was resumed in Portal (#2017 / b473cac4 does not work in the running app)
status: verified
severity: major
kind: bug
area: ai/coder/claude-code (agents + threads)
mode: tauri
found: 2026-11-27
---

## Use case

Start a Claude Code session in a terminal, carry on in Portal, go back to the terminal, and
read the whole conversation in Portal. This is the case b473cac4 set out to fix.

## Steps

1. In a scratch folder: `claude -p "reply with the single word alpha" --model haiku`.
2. Wait ~45s, open the imported session in AI > Code > Claude Code, send `reply beta`, then
   "End run".
3. In the terminal: `claude -p --resume <id> "reply gamma" --model haiku`. Wait ~45s.
4. Optional: `... --resume <id> "reply delta"` and at once send `reply epsilon` from Portal.

## Expected

gamma appears once in the thread; delta appears above epsilon.

## Actual

The thread shows alpha, beta, epsilon. gamma and delta never appear, live or after reload,
and the next Portal run's end mark (`transcript_turns` 4 -> 10) skips past them for good.
No error in the UI or the log. The session id stayed the same throughout.

The sweep did read them: `agents_get_session` rows are
alpha, beta, gamma, delta, epsilon in order, while `coder_thread_snapshot` has only
alpha, beta, epsilon.

## Evidence

`.claude/qa/shots/QA-198-before-thread-missing-terminal-turns.png`

`agents_get_session(...).events` still holds the Portal run's `agent_events` after the sweep
replaced the session row: 18 rows (written 23:12:10-23:13:16) after the 23:13:47 replace, 36
after the second run. `legacy_import::from_transcript` requires `events == 0`, so
`transcript_tail` returns `Resync::Unchanged` silently.

Where to look (inferred, not confirmed on the live DB): `agents/transcripts.rs` `store()`
deletes `agent_messages` explicitly but leaves `agent_events` to the FK cascade. The unit
test (`sweep_imports_once_dedups_across_dirs_and_reimports_on_growth`) says the cascade
works on a freshly migrated DB; on this instance (a copy of the real DB) the rows survive.
Check `PRAGMA foreign_key_list(agent_events)` / `PRAGMA foreign_keys` on a real database.
`delete_session` relies on the same cascade, so deleted sessions may leave rows behind too
(not tested).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-198.mjs` (use whichever CDP port your dev
instance has; makes three one-word haiku calls). Run once end to end on 2026-11-27 on a fresh
session (9db45f6b): `gamma in synced rows: true | gamma in thread: false`, 18 `agent_events`
survived the replace, `REPRODUCED`.

## Fix

**Root cause: only half established. Please rerun the live repro before trusting this.**

- Confirmed: a Portal run's `agent_events` outliving the sweep's replace gives exactly this
  symptom. With `PRAGMA foreign_keys = OFF`, the new round-trip test (real sweep, hub and
  resume; fake CLI) ends with a thread holding alpha and beta but no gamma.
- Not confirmed: why they would outlive it in the app. With foreign keys on, the same round
  trip passes on a fresh database and on a copy of today's dev database. The dev database
  declares the cascade, has no triggers and currently holds no events; sqlx turns
  `foreign_keys` on per connection and no app code turns it off. The live repro was not run.

Fix: the replace now deletes `agent_events` itself, as it already did `agent_messages`, and
logs `N events outlived their session row (cascade did not run)` if any were left. If that
line shows up in the dev log, the cascade really is failing. If the repro still fails
without it, the cause is something else. Turns an earlier end mark already passed stay
missing from those threads.

**Step 4 (confirmed by test): the run-end mark counted every transcript turn**, including
ones a terminal wrote while the Portal run was open, so those never reached the thread. Now,
when the run ends, whatever the transcript gained that is not one of the run's own messages
is added to the thread: turns from before the run's first reply above its prompt, the rest
below, in one commit with the mark. The CLI's own entries (task notifications, compaction
summary, interrupt mark) are left out. They appear when the run ends ("End run"), not live.

Known limits:

- Turns an earlier end mark already passed are not recovered. Only a count was stored and
  the rows that told that run's turns apart have been replaced, so a text match against the
  thread could repeat turns.
- If the app quits while a Portal run is open, terminal turns made during it stay missing
  (the run's start position is held in memory).
- Slash commands are matched in the CLI's tagged form, and a plain prompt that was never
  written (run ended first) no longer blocks the rest. If a run's own message still cannot
  be recognised, nothing is added: a **Portal:** note in the thread says turns may be
  missing and how to read them, and the log says `terminal turns made during this run were
  not added`.
- If a terminal and Portal send the same text during one run, the copies cannot be told
  apart, so their order in the thread may be wrong.
- The matching rests on how the CLI writes transcripts; the tests use a fake CLI.

Files, under `src-tauri/portal-core/src/domains/`: `agents/transcripts.rs`,
`agents/service.rs`, `threads/types.rs`, `threads/decide.rs`, `threads/hub.rs`.

Checks: `terminal_turns_reach_a_thread_resumed_in_portal`,
`terminal_turns_during_a_portal_run_reach_the_thread` and
`terminal_turns_survive_a_prompt_the_cli_did_not_keep_as_typed` each fail without their fix;
`cargo test --lib -- domains::agents domains::threads` 102 passed; `cargo check` (src-tauri)
and `cargo clippy --all-targets` (portal-core) pass.

## Verification

2026-11-30, mode: tauri (dev app on :9222, HEAD cf239d9). Not re-run (it needs `claude -p` prompts). It stays `open` on purpose: it was filed after b473cac4, against that commit ("does not work in the running app"), and the only later commit (cf239d9) is the issue itself, so no fix has landed. One note for the coder, read-only on the dev DB: `agent_events` does declare `ON DELETE CASCADE` to `agent_sessions` (0 orphan rows now), so the suspected missing cascade is not visible in the schema; check whether the pragma/write order explains the surviving rows.

2026-12-07, mode tauri, throwaway instance 2, rebuilt at 17:18 from the tree with the latest
agents/threads edits (newest source 16:46). Real `claude` CLI 2.1.333, haiku. **Result: verified.**

- `QA-198.mjs`: gamma in synced rows and in the thread (once), 0 surviving `agent_events`,
  "not reproduced". Log has 0 "events outlived their session row" lines.
- Step 4 (`QA-198-step4.mjs`): terminal delta started with Portal epsilon, then a terminal zeta while
  the run was open: all seven turns once, delta above epsilon, nothing added by a later sweep.
- Slash commands from the real composer (`QA-198-slash.mjs`): `/compact` while a terminal turn was
  being written, and `/compact` later in an open run: terminal turn once, `/compact` once.
- Run ended before its prompt was written (`cutfast`, transcript confirms): terminal turn once.
- `/context` in a run that also had a terminal turn: the turn is NOT added; the thread shows the
  "Portal: ... may be missing turns" note with `claude --resume <id>` (log line "were not added").
  Accepted as the documented limit. The CLI records that command's output as a `system
  local_command` entry. With no terminal turn, `/context` shows no note.
  `.claude/qa/shots/QA-198-after-slash-inrun-2.png`.
- Ordering, as the Fix describes but worth knowing: terminal turns written after the run's first
  reply are appended below the whole run, so in the concurrent case delta's reply sits under eta,
  away from its prompt.

Not tested: quitting the app with a run open (documented limit).
