---
id: QA-304
title: "Terminal command history is never saved: save_command_history rejects every entry (missing field tab_id), shown only in the console"
status: verified
severity: major
kind: bug
area: terminal (command history persistence)
mode: tauri
found: 2026-12-05
---

## Use case

Run commands in the Terminal, close or reload Portal, and find them again in the Terminal's History panel.

## Steps

1. Open Terminal, run `echo QA-304 history`, then `exit` (history is saved when the shell ends).
2. Watch the console. Reload the Terminal page, open the History panel (History button).

## Expected

The commands are stored and listed again after the reload; a save that fails tells the user.

## Actual

The console shows `Failed to save command history: Error: invalid args 'entries' for command 'save_command_history': missing field 'tab_id'`. After the reload the History panel says "No commands executed yet". Nothing on screen reports the failure.

Cause (proved over rpc): `saveToBackend` in `src/lib/domains/terminal/stores/commandHistoryStore.ts` sends each entry with camelCase keys (`tabId`, `exitCode`), but the Rust `CommandHistoryEntry` in `src-tauri/src/domains/terminal/commands.rs` (~line 428) has no `#[serde(rename_all = "camelCase")]` and wants `tab_id` / `exit_code`. `save_command_history` with `tabId` entries returns `{"error":"save_command_history: bad argument 'entries': missing field 'tab_id'"}`; the same call with `tab_id`/`exit_code` entries succeeds and `load_command_history` returns them. The loader hands back snake_case keys too, so check the load mapping when fixing. Saving is also only attempted from `completeCurrentCommand`, i.e. when the shell process exits (see QA-305), so a normal session never saves at all.

## Evidence

`.claude/qa/shots/QA-304-before-terminal-history-empty-after-reload.png`, `.claude/qa/shots/QA-304-before-terminal-history-empty-script.png`; console line above. Rpc proof on instance 2 with a throwaway tab id `QA-304-tab` (removed again).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-304-terminal-history-save-fails.mjs` (runs `echo` then `exit` in the Terminal; set `PORTAL_RPC_PORT` for another instance).

## Fix

**Root cause (three parts):** (1) `saveToBackend` sent camelCase entry keys (`tabId`, `exitCode`) but the Rust `CommandHistoryEntry` has no serde rename, so every save failed with "missing field `tab_id`"; (2) a save was only attempted from `TerminalService.completeCurrentCommand`, i.e. when the shell process exits; (3) `loadFromBackend` existed but nothing called it, so nothing was read back after a reload. Failures were `console.error` only.

**Fix (frontend, plus one Rust change from review: `save_command_history` now deletes and inserts inside one transaction, so a `load_command_history` that runs during a reload's flush sees the old list or the new one, never a partial one; wire shape and command names unchanged):**
- New pure mapper `src/lib/domains/terminal/utils/normalizeCommandHistory.ts`: `toCommandHistoryWire` (exact keys `id, tab_id, timestamp, command, output, exit_code, duration, intercepted`; options sent as `null`; `exit_code`/`duration` truncated to whole numbers and clamped to the Rust ranges (`i32`; `0..Number.MAX_SAFE_INTEGER` for the `u64`), so a stepped-back clock cannot make every save fail; output capped to the last 64 KB per entry, never starting on half of a surrogate pair) and `normalizeCommandHistory` (snake_case rows from `load_command_history` back to the camelCase TS entry; unusable rows dropped and logged; `null` result = empty, a non-list throws).
- `commandHistoryStore.ts`: every `addEntry` / `updateEntry` / `clearHistory` marks the tab dirty and a save goes out at most 1 s after the first unsaved change (`SAVE_DELAY_MS`), one save at a time per tab. `flush(tabId?)` sends at once. A `pagehide` / `beforeunload` listener (hooked on the first change, not at import) flushes on reload or close. `loadFromBackend(tabId)` reads the stored rows once per tab and merges them with this session's entries; a save first waits for that read and is skipped (logged) if the read failed, because a save replaces the tab's stored history. Clear now also saves the empty list so the stored copy goes too. `addEntryWithPersistence` is gone (its only caller was `completeCurrentCommand`).
- Failures: logged every time through the scoped logger (`createLogger('CommandHistory')`), shown with `toast.error` at most once per 60 s per kind (save / load / delete). A save that fails, or is skipped because the load failed, marks the tab dirty again and is retried after 2 s, 4 s, 8 s, 16 s, 32 s (5 retries); after that the tab waits for its next change. A Clear while a load is under way no longer gets the stored rows merged back. In-memory output per entry is capped to the same 64 KB tail as the wire.
- Closing a tab (`terminalActions.closeTab`, reached only from the tab's close button and Ctrl+W; a reload or quit restores the tabs from localStorage under the same ids, so nothing is deleted then) calls `commandHistoryStore.dropTab`: the tab's history, saves and loads are forgotten and its stored rows deleted with the existing `clear_command_history`, after any save still under way; whatever a dying process records afterwards is ignored.
- Per-command saving: `commandBlockStore.onCommandCompleted(listener)` hands out the shell's own end-of-command report (OSC 133 `B`, the `shell-integration-event-v2` event with output, exit code, duration). Only the process-wrapped event is forwarded, because the backend also emits a bare duplicate. `TerminalSession.svelte` (on mount) listens, calls `TerminalService.recordCompletedCommand`, which calls `commandHistoryStore.recordCompleted`: it completes the entry added at submit (marked `running`): the oldest one with the same text, else (the shell may word the command differently, e.g. `grep x` for `ls | grep x`) the oldest submitted one, keeping the text the user sent; it adds an entry only when nothing is waiting. A `running` entry older than 10 minutes is expired so none waits forever. The process-exit path matches by exact text only. It also loads the tab's stored history on mount and flushes on unmount (tab close, leaving the page). `completeCurrentCommand` still runs at process exit and still calls `patternCollector.collectCommandPattern` exactly as before (QA-305 untouched); it now records the exit-time command only if the shell had not already reported it, which also removes the duplicate entry it used to add for the last command.
- Honest limit: a shell without hooks (cmd.exe; powershell/pwsh/zsh/bash have them) reports no per-command end, so its commands are saved when submitted (command text, no exit code) and the last one is completed at process exit.

**Files:** `src/lib/domains/terminal/utils/normalizeCommandHistory.ts` (new) and `.test.ts` (new), `src/lib/domains/terminal/stores/commandHistoryStore.ts` and new `.test.ts`, `src/lib/domains/terminal/stores/commandBlockStore.ts` (+ test), `src/lib/domains/terminal/services/terminalService.ts` (+ new `.test.ts`), `src/lib/domains/terminal/stores/terminalStore.ts`, `src/lib/domains/terminal/components/core/TerminalSession.svelte`, `src-tauri/src/domains/terminal/commands.rs` (transaction).

**Checks (worktree `D:/projects/portal-desktop-qa-term`, branch `fix/qa-304-306-terminal-history`, uncommitted):** `pnpm exec vitest run src/lib/domains/terminal` 8 files / 96 tests pass (the wire test asserts the exact key set and values); `pnpm check` 0 errors, 123 warnings (baseline 123); eslint 0 errors, 3217 warnings (new files add 0); shadcn UI check passed; `prettier --check .` flags only `.claude/handoff.md`, whose fix (39b048fb) is on main but not on this branch; `cargo check` and `cargo build` from `src-tauri` pass, no new warning in `terminal/`. The live-app repro (`QA-304-...mjs`) was not run by the developer; the debug exe at `D:/build/cargo/portal-desktop/debug/portal_desktop.exe` was rebuilt from the worktree for the tester.

**Other ids:** QA-306 (same store). QA-305 (learning) deliberately unchanged. The MCP does not call `save_command_history` / `load_command_history` (grep of `portal.js`: none), so no MCP impact.

**Reopened pass (3 rows per command):** root cause as the tester proved: `commandBlockStore.startShellIntegrationListener` set its `listenerStarted` guard only after `await import(...)` / `await listen(...)`, so BlocksView (`:28`), TerminalWorkspace (`:151`) and CommandBlocksPanel (`:19`), which all start it at mount, each registered their own `shell-integration-event` / `-v2` pair and every shell report ran `onCommandCompleted` three times; the 2nd and 3rd `recordCompleted` found no waiting entry and added rows. Fix, all in `src/lib/domains/terminal/stores/commandBlockStore.ts` (frontend only, no Rust, no component changed):
- `startShellIntegrationListener` now takes the guard synchronously: the first call stores the in-flight registration promise and every later caller gets that same promise (and so also waits until the listeners exist). A failed registration (browser, or the second `listen` rejecting) unlistens whatever was half registered and clears the promise so a later call retries, as before. `reset()` bumps a generation counter, clears the promise and unlistens; a registration still pending at that moment unlistens itself instead of attaching to the reset store.
- Completions are de-duplicated at the one place they enter history: the wrapped event's dispatch to `onCommandCompleted` listeners is keyed `<process_id>:<completed.id>` (the Rust `CommandBlock.id` is `cmd_<counter>` per process, so the pair names one command) in a set capped at `MAX_SEEN_COMPLETIONS` = 500, oldest dropped first, cleared by `reset()`. A repeat of a report is ignored (the first one wins), so even a double delivery cannot add or complete a row twice. The block upsert itself was already idempotent by id.
- Other listener starts in the terminal domain checked: `terminalOutputBus.ensureListener` already sets its `setupPromise` synchronously (and drops the listener on HMR); `commandBlockStore` is the only other `listen(...)` caller. Other double-record paths checked with grep: `TerminalService.recordCompletedCommand` has one caller (the `onCommandCompleted` subscription in `TerminalSession.svelte`, rendered once per tab: the two `<TerminalSession>` in TerminalWorkspace are the branches of one `{#if}`), and `patternCollector.collectCommandPattern` is called only from `completeCurrentCommand` at process exit, once per command (now covered by a test).
- Tests (12 new; fail on the old code, 11 of them confirmed by running the new tests against the previous `commandBlockStore.ts`): `commandBlockStore.test.ts` (three callers starting the listener while one registration is under way register once, a later caller waits for the registration in flight, one shell report through the duplicated mounts gives one completion, a report repeated 3 times is reported once and the first report wins, same id from another process and the next command are still reported, the seen set is bounded, half-made registration is dropped and retried, `reset()` tears down both a finished and a pending registration); `terminalService.test.ts` (real block store -> `TerminalSession`'s subscription -> history: submitted entry + three components mounting + report gives ONE completed row, the same report delivered three times gives ONE row, two commands each with repeated reports give two rows and the learning collector is called exactly once per command).
- Checks (worktree `D:/projects/portal-desktop-qa-term`, branch `fix/qa-304-three-rows` cut from main 3d6f7945, uncommitted): `pnpm exec vitest run src/lib/domains/terminal` 8 files / 108 tests pass (was 96); `pnpm check` 0 errors, 123 warnings (baseline 123); `pnpm exec eslint src` 0 errors, 3217 warnings (baseline); `pnpm lint` exit 0 (prettier, eslint, shadcn UI check passed). The live repro `.claude/qa/scripts/QA-304-history-has-three-rows-per-command.mjs` (expects `ok: one row`) was not run by the developer: it needs the app, which this pass does not launch.

## Verification

**2026-12-05, mode tauri** (dev instance 2: debug exe built from main's source at `D:/build/cargo/portal-desktop/debug`, vite from `portal-desktop-qa-term`, PowerShell shell; also a Git Bash and a Command Prompt tab for case 10). **Reopened: the saving works but every command now lists 3 times (6 in a second tab).**

What works (rerun, not just read):
- Save: no `missing field tab_id` anywhere in the console; `echo qa-304-a`, reload, History lists it, `load_command_history` returns it (`tab_id`, `exit_code: 0`, `duration`, output).
- Restart: stopped and restarted instance 2 (same data dir, same tab id `21d3725e...`): History 76 rows = rpc 76 rows.
- `exit`: listed once with exit 0 (`\\ Process exited with code: 0`); learning `get_recent_events` gained one `command_executed exit` event, learning left ON.
- Race: 30 `echo qa5a-NN` typed in 2.5 s then reload at once, reload again: 30/30 distinct commands in History and in rpc each time (88 -> 88 -> 88 rows); repeat with 1.4 s typing and an instant reload: 30/30 (100 -> 100 -> 100, the 100-entry cap). No shrink.
- Clear: History Clear -> empty, rpc 0, reload still empty. Reload and Clear clicked 1.2 s later while the page was loading: empty after 5 s and after another reload (rpc 0).
- Two tabs: each shows only its own commands after a reload (rpc agrees); closing Terminal 2 with its close button emptied its rows (rpc 0) and left Terminal 1's; two plain reloads deleted nothing.
- ArrowUp recalls newest first (third, second, first); an Escape-dismissed suggestion list stayed shut when a 4 s command finished (see QA-306).
- Failures (page.route on `ipc.localhost`): `save_command_history` 500: exactly one error toast in 60 s, 8 failing calls at t = 1.1, 3.1, 5.1, 9.1, 11.1, 15.1, 23.2, 39.2 s, 8 matching `ERROR frontend CommandHistory` lines plus the toast line in instance 2's `portal.jsonl`; unblocked: all 4 commands stored within 1 s by the retry. `load_command_history` 500: one toast "Could not load the terminal command history", panel empty, 2 commands run meanwhile, stored rows unchanged (84 -> 84) while it failed, after unblocking they were saved with the old rows kept (86); "Not saving command history ... its stored history could not be read" logged each time.

**Still wrong (new, caused by the completion path this fix added):** one typed command gives three History rows. After `echo hi` with the panel open: 3 rows in the panel and 3 in rpc (ids differ; one is the submit entry completed, two have `intercepted:false`, the shell's wording of the command, with a trailing `\n` from the second command on, same timestamp and duration). Seen in every page load where the shell integration worked (about 25 loads, never one clean row), PowerShell and cmd.exe alike; a second tab stored 12 rows for 2 commands. Effects: the History panel is triple, ArrowUp steps through the copies, the 100-entry cap holds about 33 commands, `exit` (process-exit path) is the only entry that appears once. This breaks the "each appears exactly once" expectation.

Root cause (proved in the page): `commandBlockStore.startShellIntegrationListener()` is called from `BlocksView.svelte:28`, `TerminalWorkspace.svelte:151` and `CommandBlocksPanel.svelte:19`; its guard `listenerStarted` is only set after `await import(...)` and `await listen(...)`, so the three calls that start together each register their own `shell-integration-event` / `-v2` listeners and `onEvent` runs 3 times per shell report. That was harmless for block upserts (same id) but not for `onCommandCompleted`: the first call completes the submitted entry, the other two find nothing running and `recordCompleted` adds an entry each. Raw check over the Tauri bridge: one bare and one wrapped `CommandCompleted` per command, yet an in-page `onCommandCompleted` listener fires 3 times. Fix direction: make `startShellIntegrationListener` idempotent (set the flag or keep the starting promise before the first await) and/or dedupe completions by the scoped block id (`<process_id>:<completed.id>`); add a store test that feeds the same completion twice.

Not an issue of this fix, filed separately: QA-308 (Git Bash never gets hooks; rows stay pending), QA-309 (PowerShell sometimes has no integration), QA-310 (History panel polish), QA-311 (each reload leaks a shell). Note the Fix text says cmd.exe has no hooks and saves at submit: in this build cmd.exe reported exit code, duration and output (3 times).

Evidence: `.claude/qa/shots/QA-304-after-history-three-rows-per-command.png`, `.claude/qa/shots/QA-304-after-history-rows-repeated-script.png`, `QA-304-after-terminal-history-kept.png` (repro script: the commands are listed after the reload), `verify-304-history-after-app-restart.png`, `verify-304-race-qa5a-after-reloads.png`, `verify-304-save-failing-one-toast.png`, `verify-304-load-failing-toast.png`.

Rerun: `CDP_PORT=9223 node .claude/qa/scripts/QA-304-history-has-three-rows-per-command.mjs` (prints `History panel rows: 3 | stored rows: 3 | completion listener calls ...: 3`, `BUG: the command is listed more than once`); it must print `ok: one row`. The original repro `QA-304-terminal-history-save-fails.mjs` now ends `ok: history shows the earlier commands` (note it ends the shell with `exit`).

## Verification (2026-12-05, second pass)

**Mode tauri**, fresh dev instance 2 (same debug exe as before, a new data copy), vite from `portal-desktop-qa-term` on branch `fix/qa-304-three-rows` (commit 0c9e7622, only `commandBlockStore.ts` changed). **Verified: one typed command is now one History row everywhere.**

- Original reopen repro: `CDP_PORT=9223 node .claude/qa/scripts/QA-304-history-has-three-rows-per-command.mjs` prints `History panel rows: 1 | stored rows: 1 (exit codes 0) | completion listener calls for that one command: 1` and `ok: one row` (was 3 / 3 / 3).
- By hand and by script (`QA-304-verify-one-row-per-command-all-shells.mjs`, PASS): PowerShell tab, one command -> 1 row with exit 0, a duration and its output; three more commands -> exactly 3 more rows, newest first (4, 3, 2, 1); a second PowerShell tab, 2 commands -> 2 rows (was 12); a Command Prompt tab, 2 commands -> 2 rows (was 6). Each row has exit code 0, duration and output. Page and console clean.
- After a page reload and after an app restart (instance stopped and started again, same data dir, same tab ids): `QA-304-verify-counts-vs-rpc.mjs` PASS both times: Terminal 1 UI 9 = rpc 9, Terminal 2 2 = 2, Terminal 3 (cmd) 2 = 2, no repeated command text.
- Regression: the QA-306 repro still prints `ok: the command ran, page intact`, console empty. 30 commands typed in 2.1 s, reload at once, reload again, 3 s later: 30/30 commands present, UI 39 = rpc 39 every time (9 earlier + exactly 30 new; before the fix this was 88 rows for the same commands), no shrink. History Clear -> UI 0, rpc 0, still 0 after a reload. Closing a tab with its button emptied only that tab's rows (Terminal 3: 33 -> 0, Terminal 2: 2 -> 0, Terminal 1 stayed at 39), and a plain reload deleted nothing. `exit` -> one `exit` row (exit 0) and rpc `get_recent_events` went 0 -> 1 (one `command_executed` event per exited shell); learning is ON.
- Own script mistakes while verifying, not product bugs: a first run counted the earlier command in the same tag (fixed with a `prior` list), and one race run typed into the wrong (active) tab; the scripts now click the first tab.

Evidence: `.claude/qa/shots/QA-304-after-history-one-row-2.png`, `QA-304-after-one-row-per-command-cmd-tab.png`, `QA-304-after-counts-match-rpc.png`, `QA-304-after-counts-match-rpc-2.png` (after the restart), `verify-304-race-qa5d-after-reloads.png`, `QA-304-after-clear-persists-after-reload.png`, `QA-306-after-terminal-command-with-history-open-2.png`.

Still open and unrelated to this issue: QA-308 (Git Bash), QA-309 (PowerShell sometimes has no integration), QA-310 (History panel polish), QA-311 (each reload leaks a shell). QA-309 did not show up in this pass (every load had integration).

