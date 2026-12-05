---
id: QA-306
title: "Terminal: running any command while the History panel is open replaces the page with '500 Something went wrong' (state_unsafe_mutation)"
status: open
severity: major
kind: bug
area: terminal
mode: tauri
found: 2026-12-05
---

## Use case

Run a command in the Terminal with the History panel showing.

## Steps

1. Open Terminal. Click History (the panel "Command History / No commands executed yet" appears; its open state is remembered across reloads).
2. Type `echo hi` in the command bar and press Enter.

## Expected

The command runs and appears as a block (and in the history list).

## Actual

The whole page is replaced by "500 Something went wrong - Internal Error" with Go back / Go home. Reloading brings the Terminal back with the panel still open, so the next command crashes it again until the user finds the History toggle and closes the panel. Console: `Svelte error: state_unsafe_mutation - Updating state inside $derived(...)`, stack `CommandHistory.svelte:66` <- `commandHistoryStore.ts:96` (a subscriber) <- `update` <- `getTabHistory` (`commandHistoryStore.ts:85`) <- `CommandInput.svelte:41` (a `$derived.by`).

Cause: `getTabHistory` (and `getEntry`, `getFilteredHistory`) read the store through the writable's `update()`, which always notifies subscribers; `CommandHistory.svelte` is a subscriber that assigns `$state` in its callback, and `CommandInput.svelte` calls `getTabHistory` inside `$derived.by`, where Svelte 5 forbids state writes. Reading should use `get(store)` (svelte/store) or a derived value, never `update`. It only bites while the History panel (a subscriber) is mounted.

## Evidence

`.claude/qa/shots/QA-306-before-terminal-500-after-first-command-history-open.png`; console error above. Seen on dev instance 2 (dev build); the state_unsafe_mutation check is not dev-only in Svelte 5, but the release was not tried.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-306-terminal-crashes-on-first-command-with-history-panel-open.mjs` (opens the panel, runs one `echo`, reports the crash, then closes the panel again).

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
