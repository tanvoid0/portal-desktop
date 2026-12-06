---
id: QA-284
title: "Learned patterns go into the Online sync snapshot; only the activity history is left out"
status: fixed
severity: minor
kind: ux
area: settings/learning, sync
mode: tauri
found: 2026-12-05
---

## Use case

A user reads the Learning page and expects what Portal remembers to stay on this machine.

## Expected

QA-277 expected "stays on this machine".

## Actual

Online sync snapshots include learned patterns; only `learning_events` is stripped. The Learning page now says: kept locally, and the learned items (not the activity history) go with your sync backup.

## Decision needed (owner)

Keep as is with the honest wording, or strip learned patterns from the snapshot too (a behaviour change in the sync snapshot builder), or add a switch.

## Evidence

Found by code reading while fixing QA-277.

## Fix

Per the owner decision. Root cause: the snapshot builder emptied only the volatile tables, so `learned_patterns` always travelled.

- New setting "Include learned patterns in the Online sync backup" (Settings > Learning > Online sync backup), default off, saved as the `sync_learned_patterns` preference. `sync/snapshot.rs` reads it from the copy it is trimming and empties `learned_patterns` unless it is a readable `true` (an unreadable switch is logged and counts as off).
- New rpc `get_sync_learned_patterns` / `set_sync_learned_patterns`. Page copy states both cases, including that restoring a backup made with the switch off brings no learned patterns back and replaces what that computer had, and that earlier uploads keep their content.
- Restore is unchanged: a snapshot that contains patterns restores them.
- Scope: learned patterns only. Learned rows in `user_preferences` still travel; nothing in the app writes any today.

Files: `src-tauri/portal-core/src/domains/sync/snapshot.rs`, `.../learning/services/learning_settings.rs`, `src-tauri/src/domains/learning/commands.rs`, `src-tauri/src/lib.rs`, `src/lib/domains/learning/{api/learningDataApi.ts,index.ts}`, `src/lib/domains/settings/components/LearningSettings.svelte`.

Checks: portal-core tests on a temp DB (off by default: no rows and no trace of the command text in the file; on: rows travel, activity never; a pre-switch snapshot with patterns still stages for restore), `cargo check`, `pnpm check`, eslint and prettier on the touched files. No real sync endpoint was called.

## Verification

<!-- qa-tester -->

## Owner decision (2026-12-06)

Add a switch: a Learning setting that controls whether learned patterns are included in the Online sync backup. Default off (privacy-first: terminal command text can be in them). Honest copy on the Learning page for both states. The sync snapshot builder honours the switch.
