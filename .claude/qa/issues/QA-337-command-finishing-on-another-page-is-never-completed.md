---
id: QA-337
title: "A command that finishes while you are on another page is never completed, and the next typed command is recorded as it"
status: verified
severity: major
kind: bug
area: terminal, learning
mode: tauri
found: 2026-12-07
---

## Use case

Start a long command, look at another page, come back and keep working.

## Steps

1. Terminal tab, input bar: `sleep 6; echo qa305-away-page`, Enter.
2. At once open another page (sidebar link, no reload), wait 9 s, come back.
3. Switch to Terminal view and type `echo qa305-typed-after-lost`, Enter.

## Expected

The first command is marked finished and learned; the typed one is recorded as itself.

## Actual

After step 2 its Command Block spins, its History row stays pending and nothing is learned (twice out of twice). After step 3 the OLD command is learned (activity row, "success") and its History row turns green with exit 0; the typed command appears nowhere in History or Learning. A background TAB is fine.

## Evidence

`.claude/qa/shots/QA-305-after-command-finished-while-away-is-not-learned.png` (spinning block, pending row).

Where (code reading): `TerminalSession.svelte` registers `onCommandCompleted` in `onMount` and drops it on leaving the page (the block never completes either, so the report itself seems to be lost); `commandHistoryStore.recordCompleted(..., { anyPending: true })` then gives the next report to the oldest pending row.

## Repro

manual - steps above

## Fix

Cause (differs from the filed guess): no report is lost, there is none to lose. Leaving `/terminal` unmounts every session, and `XtermSession.destroy()` kills an interactive shell (`killOnDestroy` defaults to true), so `sleep 6; echo ...` dies with its shell after about a second and never "finishes". Nothing then settled what waited on it: the history row (`running`) and the block stayed pending, and the process-exit event is never handled because the output subscription is dropped before the kill. Then `recordCompleted(..., { anyPending: true })` gave the report of the tab's NEW shell (the typed command) to the oldest pending row, which belonged to the dead shell: that row went green with the typed command's exit 0, the OLD text was learned as a success, and the typed command was recorded nowhere.

Change:
- History rows (`running`, memory only) and the tracked command now carry the `processId` of the shell they were sent to (`TerminalSession.svelte` passes it; `sendInput` takes it from the process it types into). `recordCompleted` leaves rows of another process alone when the report names its own, so a report can only complete what was sent to its shell.
- `TerminalService.endProcess` runs when a process is killed (`killProcess`, which tab close, page leave and the script runner all use) and when its exit is handled: `commandHistoryStore.settleProcess` stops its rows waiting (exit code stays unknown), `commandBlockStore.endProcess` stops its blocks spinning (failed when no code is known, the shell's code on exit), and a tracked command of that process is dropped so a later exit cannot record it.
- Files: `terminalService.ts`, `stores/commandHistoryStore.ts`, `stores/commandBlockStore.ts`, `components/core/TerminalSession.svelte`.

Review follow-ups, same change:
- `completeCurrentCommand` takes the exiting process id and leaves a command tracked for another process alone, so a script or one-shot process exiting no longer writes a tab's typed command into its own history with its own exit code.
- `scriptRunner.svelte.ts` tracks its command with its process id (the only other `startCommandTracking` caller), so Stop drops it.
- `killProcess` marks the process as being killed before asking for the kill; its exit event, handled before the kill returns, then settles rows and blocks but neither records nor learns the cut-short command. The mark is cleared when the process is settled, or when the kill fails (then the process's own exit is recorded as usual).
- The command bar's send moved into `TerminalService.submitCommand`. If sending fails the row is taken back out of history (`commandHistoryStore.removeEntry`), the tracked command is dropped, the block is completed as failed and `TerminalSession` shows `toast.error` (the failed send is also logged by `sendInput`). Before, the row stayed running with this process's id and the `catch {}` showed nothing.
- Tests: `terminalService.test.ts` (exit of another process, kill race, failed kill, failed send), `custom_scripts/state/scriptRunner.test.ts`.

Now expected (what to verify): the away command's block stops spinning and its History row stops pending, with no exit code and nothing learned for it (it was killed, so it has no outcome); the command typed after coming back is its own History row, with its own exit code, and is the one learned.

Not changed, owner call: leaving the page still kills the shell and any command in it. Expected in the issue, "marked finished and learned", only holds if shells survive navigation (a session registry that outlives the page and re-attaches xterm, and moving the `onCommandCompleted` wiring out of `TerminalSession`). That is a design change, not a fix; left alone.

Test: `terminalService.test.ts`, "a command whose shell went away before it finished" (failed before the change: row and block stay pending, the typed command's report completes the old row and learns the old text), plus store tests in `commandHistoryStore.test.ts` and `commandBlockStore.test.ts`.

Checks: vitest `src/lib/domains/terminal` (187 passed), `pnpm check`, `pnpm lint`. Not run live. No Rust change, no RPC change (no MCP impact).

Follow-up after the live check (QA loop 3, commit 2e832b0b): the live check reopened one part, a settled row with no exit code still read as pending. The History row and its details dialog now read the row's `running` flag through the pure `utils/historyStatus.ts`: a row with no exit code and `running: false` shows "Ended without a result" with the line "The shell was closed before it reported how this command finished", and only `running: true` keeps the hourglass; the dialog follows the live row (and no longer goes blank when its row leaves history). The reading depends on `endedBy`, so a stored row or an OSC 133 end without a code is not claimed to be a closed shell. Typed keys into an exited shell now toast once per process (QA-376). Still open, owner call: "finished and learned after navigation", which needs shells that survive leaving the page.
Not yet re-checked live: rerun `QA-337-live-away.mjs`; the row must not read the hourglass / "Running" after coming back.

## Verification

2026-12-09, mode tauri (dev instance 2, CDP :9223), fresh Git Bash tab. Script `QA-337-live-away.mjs` (4 clean away runs) and `QA-337-live-send-after-exit.mjs`.
Reran the Fix note's scenario: input bar `sleep 6; echo qa337-done-away`, Enter; 1.5 s later left /terminal by the sidebar (Projects) with no reload, stayed 8 s, came back via the sidebar, then in the Terminal view typed `echo qa337-typed-after`, Enter.
What holds:
- The away command's Command Block stops spinning (after coming back it is a red failed block, no spinner anywhere): holds.
- Nothing is learned for the away command (rpc `get_all_patterns` held no `qa337-done-away` pattern after the run, after forgetting earlier test rows first): holds.
- The command typed after coming back is its own History row, `echo qa337-typed-after`, with its own exit code (green, exit 0, 42-87 ms) and is the one learned (one pattern, `You ran "echo qa337-typed-after" in the Terminal`); the old row did not take its exit code: holds.
- Failed send: typed `exit` in the Terminal view (shell exits, "Process exited with code: 0"), then sent `echo qa337-into-dead-shell` from the input bar: toast.error "Could not send the command" appeared, no History row was added for it, no spinner, console `Failed to send input: Error: No stdin handle found for process`: holds.
What does NOT hold: "its History row stops pending". After coming back the away command's History row still shows the hourglass exactly as while it was running (`⏳ sleep 6; echo qa337-done-away`), and opening it shows `Status: ⏳ Running` and `(No output)`. It will never finish. Cause (code, `CommandHistory.svelte`): `getStatusIcon` returns `⏳` for any entry without an exit code and the details dialog prints `Running` for it; `entry.running` is never read there, so `settleProcess` (which only flips `running` to false) cannot change what the user sees. The Command Blocks panel (red failed) and the History panel (hourglass, "Running") now disagree about the same command.
Needed to close: show a settled row without an exit code as ended without a result (own icon, and "Ended, no result" or similar in the details dialog and the tooltip), keyed on `running` being false and no `exitCode`; keep the hourglass for rows that are really still `running`. Re-run `QA-337-live-away.mjs`: the row must not read `⏳` / `Running` after coming back.
Open owner decision, NOT a reason for this reopening: "finished and learned" for a command that ends while the page is left only holds if shells survive navigation (design change, as the Fix note says). Not tested, not reopened for.
Also seen once (not reproducible, 1 of 4 away runs, the run where leaving took 5.7 s under load so the 6 s command was nearly done): after coming back Command Blocks showed `0 total` and the empty "Run a command below" state instead of the failed block (`QA-337-after-away-command-stops-pending-3.png`).
Screenshots: `QA-337-after-away-command-stops-pending.png` (block red, History row hourglass), `QA-337-after-away-row-details-says-running-2.png` (details dialog "Status: Running"), `QA-337-after-typed-command-own-history-row-2.png` (typed command own green row), `QA-337-after-send-into-exited-shell-toast.png` (toast, no stuck row), `QA-337-after-shell-exited-terminal-view.png`.
Screenshots NOT to cite: `QA-337-after-away-command-settled.png` and `QA-337-after-typed-command-own-row.png` come from my first run, where the sidebar click had not left the page yet (Playwright's `page.url()` is stale after in-app navigation, so the script went on); `QA-337-after-away-row-details-says-running.png` was taken before the dialog opened. Kept, as screenshots are never deleted.
Status: the fix for this reopening landed in commit 2e832b0b (see `## Fix`) and has not been re-checked live, so the file reads `fixed` again.
Recorded on the board from the qa-tester's report of the same day (QA loop 3); the board could not be written from that session group when the test ran.

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11): re-check of the reopened part. Result: verified.
Ran `.claude/qa/scripts/QA-337-live-away-nohist.mjs` (a copy of `QA-337-live-away.mjs` that first types `unset HISTFILE` in the fresh Git Bash tab, so ~/.bash_history stays untouched, with the History-row and dialog checks made explicit; the Blocks-view toggle title is `Blocks view (Warp-style)`, so the old script's selector for it never matched) and `QA-376-live-toast-reason-nohist.mjs` (covers `QA-337-live-send-after-exit.mjs`: exit, then send from the input bar). Same steps: input bar `sleep 6; echo qa337-done-away`, Enter, 1.5 s later sidebar to Projects (left after 2102 ms, no reload), 8 s away, back via the sidebar, then `echo qa337-typed-after` typed in the Terminal view.
- 1.5 s after Enter, on /terminal: History row `⏳ sleep 6; echo qa337-done-away` (really running: the hourglass belongs here) and two spinners.
- After coming back: no spinner anywhere (the block is red, failed); the History row reads `❔ sleep 6; echo qa337-done-away`, no hourglass; its details dialog reads "Status: ❔ Ended without a result - The shell was closed before it reported how this command finished.", no "Running". This is the part that failed on 2026-12-09: holds now.
- Nothing learned for the away command (rpc `get_all_patterns` holds no `qa337-done-away`): holds.
- The typed-after command is its own History row, `echo qa337-typed-after`, green, 33 ms, its own output; the away row kept its `❔` (it did not take the typed command's exit code); one pattern learned, for the typed command: holds.
- Failed send into an exited shell: typed `exit` in the Terminal view ("Process exited with code: 0"), then `echo qa337-into-dead-shell` from the input bar: toast.error "Could not send the command" with the reason (see QA-376), no History row added, 0 spinners: holds (2 runs).
- The 2026-12-09 oddity (Command Blocks `0 total` after coming back) did not show in this run.
Screenshots: `QA-337-after-away-row-ended-without-result.png` (red block, History row `❔`), `QA-337-after-away-row-details-ended-without-result.png` (dialog "Ended without a result"), `QA-337-after-typed-command-own-history-row-round3.png` (typed command's own green row next to the `❔` away row), `QA-376-after-send-into-exited-shell-toast-reason-3.png` (failed-send toast). All taken after the page had loaded.
Still the owner's call, not tested and not a reason to reopen: finished and learned for a command that ends while the page is left (needs shells that survive navigation).
Cleanup: tab closed, learned patterns forgotten (instance 2's pattern list is back to its 75 earlier ids).
