---
id: QA-340
title: "Saved terminal screens go into the Online sync backup, so command text and output travel whatever the Learning switch says"
status: verified
severity: major
kind: ux
area: sync, learning, terminal
mode: tauri
found: 2026-12-07
---

## Use case

Keep terminal command text out of the Online sync backup.

## Steps

1. Run `echo qa290-keep-me` in a tab and leave it open.
2. Make a snapshot with "Include learned patterns" off (done against a local fake server, decrypted).

## Expected

The command is not in it (owner's QA-284 reason: command text should not travel by default).

## Actual

With learned_patterns, learning_events and terminal_command_history all empty, the snapshot still mentions the command; `terminal_sessions.scrollback_buffer_json` holds the screen lines (commands AND their output). Same after "Forget this" on `qa290-forget-me`. A secret printed on screen would travel too, even though Learning refused to store it (not tried with a secret).

## Evidence

Why a decision: `sync/snapshot.rs` `VOLATILE_TABLES` keeps every unlisted table by design; `terminal_command_history` is listed, `terminal_sessions` is not. Strip it, or say so on the page.

## Repro

manual - steps above

## Decision

2026-12-07, owner: strip them. Saved terminal screens stay out of the Online sync backup; a restore
not bringing scrollback back is accepted.

## Fix

Root cause: `build_gzipped_copy` trimmed whole tables only, and `terminal_sessions` was not among
them, so its saved screen went up with the rest.

Fix: the snapshot copy (never the live DB) sets `terminal_sessions.scrollback_buffer_json` to `[]`
before the VACUUM, whatever the Learning switch says. The rows stay (folder, size, last activity), so
a restore loses only the screens. Backups uploaded earlier still hold theirs.

Other carriers checked: `terminal_command_history`, `script_executions`, `pipeline_executions`,
`learning_events`, `agent_events` were already emptied; `learned_patterns` follows its switch;
`terminal_sessions.environment_json` is `{}` today (no caller passes a Terminal `env`). Left in the
backup, outside the decision: `terminal_notes` (typed by the user) and agent/coder/AI conversation
tables, whose transcripts can quote command output. Sync and Learning page copy is still true, so no
frontend change. No MCP impact.

Files: `src-tauri/portal-core/src/domains/sync/snapshot.rs`.

Checks: `cargo test --lib` for logger, sync and learning (38 passed, incl. a new
snapshot-then-restore test), `cargo clippy --lib --tests` (no warnings in touched files),
`cargo check`. Not run against the app and a fake sync server.

To verify: repeat the steps; the decrypted copy's `scrollback_buffer_json` is `[]`.

## Verification

2026-12-07, mode tauri, throwaway instance 2 (CDP 9223), main 33d91858 + the uncommitted fixes,
local fake sync server (`QA-340-fake-sync.mjs`), fake strings only. **Result: verified.**

- Real Terminal: ran `echo qa340-keep-me` and a command that printed a fake password. Live DB:
  `terminal_sessions` held both (4 saved tabs).
- Backup from Settings > Online sync, "Include learned patterns" off, blob decrypted:
  `scrollback_buffer_json` is `[]` in all 4 rows (folder, size, last activity kept);
  `terminal_command_history`, `learned_patterns`, `learning_events` 0 rows; none of the three
  strings anywhere in the file. The live DB still held the screens.
- Same with the switch on: screens still `[]`; only the one learned pattern added for the check
  travelled.
- Restore from cloud (v2), confirm, "Restart now" on the instance: applied (a project made after
  the backup was gone, `.pre-restore.bak` written), the 4 tabs came back with their folder and an
  empty screen, the Terminal page opened without console errors.
  `.claude/qa/shots/QA-340-after-backup-against-fake-server.png`,
  `.claude/qa/shots/QA-340-after-restore-terminal-screen-empty.png`.
