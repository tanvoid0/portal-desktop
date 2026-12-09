---
id: QA-337
title: "A command that finishes while you are on another page is never completed, and the next typed command is recorded as it"
status: fixed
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

## Verification

<!-- qa-tester -->
