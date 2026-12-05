---
id: QA-306
title: "Terminal: running any command while the History panel is open replaces the page with '500 Something went wrong' (state_unsafe_mutation)"
status: verified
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

**Root cause:** `getTabHistory`, `getEntry` and `getFilteredHistory` in `commandHistoryStore.ts` read the writable through `update()`, which always notifies subscribers. `CommandHistory.svelte` is a subscriber that assigns `$state`, and `CommandInput.svelte` read `getTabHistory` inside a `$derived.by`, so the notification wrote state inside a derived (`state_unsafe_mutation`).

**Fix:**
- The three getters now read with `get(store)` from `svelte/store`, which calls no other subscriber.
- Same pattern found and fixed in `sessionStore.getSession` (no callers today, same trap). The other terminal-domain readers (`terminalStore.getTabByProcessId`, `getProcessByTabId`, `getSavedTerminalOutput`, `commandBlockStore.getBlocksForTab`) already use `subscribe()()` or `get()`; no other `update()`-as-getter exists in the domain.
- `CommandInput.svelte`: `history` is now `$derived($commandHistoryStore.entries[tabId] ?? [])`. The old derived depended on nothing but `tabId`, so the command bar never saw new commands; reading the store value makes it follow them. The store is newest-first, and the arrow-key code indexed from the other end (ArrowUp recalled the oldest command), so it now steps through `history` newest-first. The step position is remembered by entry id (an entry added meanwhile shifts every index), and a list the user dismissed with Escape is no longer re-opened when a command finishes (the suggestion effect only re-opens when the input text changes); a tab without history uses one shared empty list so unrelated store changes do not re-run it.
- Test `src/lib/domains/terminal/stores/commandHistoryStore.test.ts` > "reads (QA-306) > do not notify subscribers" subscribes, calls the three getters and expects no notification. Run against the old store file it fails ("expected vi.fn() to not be called at all, but actually been called 3 times"); against the fix it passes.

**Files:** `src/lib/domains/terminal/stores/commandHistoryStore.ts`, `src/lib/domains/terminal/stores/sessionStore.ts`, `src/lib/domains/terminal/components/ai/CommandInput.svelte`, new `src/lib/domains/terminal/stores/commandHistoryStore.test.ts`.

**Checks (worktree `D:/projects/portal-desktop-qa-term`, branch `fix/qa-304-306-terminal-history`, uncommitted):** `pnpm exec vitest run src/lib/domains/terminal` 8 files / 96 tests pass; `pnpm check` 0 errors, 123 warnings (baseline 123); eslint 0 errors, 3217 warnings (new files add 0); shadcn UI check passed; `prettier --check .` flags only `.claude/handoff.md`, whose fix (39b048fb) is on main but not on this branch. The live-app repro (`QA-306-...mjs`) was not run by the developer; the debug exe at `D:/build/cargo/portal-desktop/debug/portal_desktop.exe` was rebuilt from the worktree for the tester. No component test exists for the command bar (the repo has no `*.svelte.test.ts` and the client project needs a Playwright browser), so the newest-first ArrowUp and the dismissed-list behaviour are checked by `pnpm check` only.

**Also covered:** the same store rewrite carries QA-304 (commands now persist; see that issue).

## Verification

**2026-12-05, mode tauri** (dev instance 2, debug exe built from main's source, vite from `portal-desktop-qa-term`). **Verified.**

- `CDP_PORT=9223 node .claude/qa/scripts/QA-306-terminal-crashes-on-first-command-with-history-panel-open.mjs`: `History panel open: true`, `ok: the command ran, page intact`, `console: []`.
- Manual steps: History panel open, `echo hi`: the block appears, no "500 Something went wrong", no `state_unsafe_mutation` in the console; the History panel lists it with check mark, `116ms`, time and output `hi`. Well over 100 more commands in the same session with the panel open (PowerShell, Command Prompt, Git Bash tabs, 30 typed in quick succession, 8 reloads in a row): the page never crashed and the console showed only the errors injected on purpose in the failure test.
- ArrowUp in the command bar: newest first (`echo qa7-third`, `echo qa7-second`, `echo qa7-first`), ArrowDown walks back to empty. Typing `echo qa7` opens the suggestion list, Escape closes it (input text kept), and when a 4 s command finishes in the background the list does not re-open.
- Caveat for the lead: the History panel lists each command 3 times, see QA-304 (reopened); that is a separate cause (non-idempotent completion listener), not this crash.

Evidence: `.claude/qa/shots/QA-306-after-terminal-command-with-history-open.png` (the repro script), `verify-306-history-open-first-command.png`, `verify-306-suggestions-open-before-dismiss.png`.
