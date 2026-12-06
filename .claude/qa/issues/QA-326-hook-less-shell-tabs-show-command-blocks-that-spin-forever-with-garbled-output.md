---
id: QA-326
title: Command Prompt / WSL tabs (shells without hooks) record a Command Block for every input-bar command that spins forever, with the echoed command and the prompt as its "output"
status: verified
severity: minor
kind: bug
area: terminal (TerminalSession.svelte, Command Blocks panel)
mode: tauri
found: 2026-12-06
---

## Use case

Open a Command Prompt or WSL tab (now that QA-317 makes them open the real shell), type a command in the input bar at the bottom, and read the Command Blocks panel on the right.

## Steps

1. Terminal, profile dropdown "WSL" (or "Command Prompt"), New tab. The tab opens in the plain Terminal view (as intended: no hooks, no blocks view).
2. In the input bar at the bottom type `echo qa326-one`, Enter. Then `echo qa326-two`, Enter.
3. Look at "Command Blocks" in the right panel, wait 10 s.

## Expected

The product call on QA-317 (2026-12-06): "A shell without hooks loses the blocks view only." So either no Command Blocks entries for a hook-less shell (panel says blocks need shell integration), or entries that finish and show only the command's output.

## Actual

The panel says "2 total" and lists both commands, each with a spinner that is still turning after 10 s (it never finishes). The "output" of each block is the echoed command, the output, and the shell's prompt(s) glued together:

- WSL: `echo qa326-two`, `qa326-two`, `tan@Zenbook:/mnt/c/Users/tanvo$`, `tan@Zenbook:/mnt/c/Users/tanvo$`
- Command Prompt: `echo qa317-bar`, then `qa317-barC:\Users\tanvo>` (output and prompt on one line, no newline).

The terminal itself is right (`qa326-one` answered, prompt back). Only the side panel is wrong: it shows a "running" command in a shell that is idle. Same for the "echo ..." entries in the History panel, which are also created with `running: true` (not checked further).

Where I looked: `src/lib/domains/terminal/components/core/TerminalSession.svelte` `handleCommandSubmit()` lines 68 to 80: "Manual block only for shells without hooks (e.g. cmd.exe)" is added with `status: 'running'` and the comment says it is completed "when the shell reports its end"; a hook-less shell never reports one. Not a regression of the QA-317 code itself: it is what a hook-less tab does, but until QA-317 the Command Prompt and WSL profiles silently opened PowerShell (which has hooks), so nobody saw it.

Principle: visibility of system status (a spinner must mean something is running); do not offer a view the shell cannot feed.

## Evidence

`.claude/qa/shots/QA-326-before-wsl-block-spinner.png`, `.claude/qa/shots/QA-326-before-command-prompt-block-spinner.png`; `.claude/qa/shots/QA-317-after-command-prompt-input-bar.png` shows the first sighting (block with spinner and `qa317-barC:\Users\tanvo>`).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-326.mjs` (throwaway instance 2; opens and closes a Command Prompt and a WSL tab; exits 1 while a block is still spinning 10 s later)

## Fix

Root cause: `TerminalSession.handleCommandSubmit()` added a manual `running` block for every input-bar command whenever the process had not reported OSC 133 yet. That fallback fits a hooked shell that has not reported its first prompt; a shell without hooks (Command Prompt, WSL) never reports, so the block spun forever and collected the echoed command and prompt as its output.

Fix (the QA-317 call: a hook-less shell only loses the blocks view):

- New `inputBarAddsBlock(shell, integrationActive)` in `terminal/utils/resolveSessionSettings.ts`: a manual block only when the integration has not reported yet AND the tab's shell is one that has hooks (`shellSupportsIntegration`, the same predicate that already starts such a tab in the plain terminal view). `handleCommandSubmit` uses it; the command is still tracked and sent exactly as before, so the input bar keeps working in every shell. PowerShell, pwsh, Git Bash and zsh behave as they did (manual block until their hooks report, none after).
- The Command Blocks panel's empty state, for a tab whose shell has no hooks, now says blocks need shell integration (new `integrated` prop on `CommandBlocksPanel`, set from `TerminalWorkspace`), instead of "No structured commands yet", so the panel explains itself. AI blocks still list.
- Did not touch the shell-integration parser or the Rust hook markers. History entries (also `running: true` at submit) are unchanged: nothing in the History UI renders a spinner for them and the store already expires stale `running` entries.

Files: `src/lib/domains/terminal/components/core/TerminalSession.svelte`, `src/lib/domains/terminal/utils/resolveSessionSettings.ts` (+ tests in `resolveSessionSettings.test.ts`), `src/lib/domains/terminal/components/widgets/CommandBlocksPanel.svelte`, `src/lib/domains/terminal/components/TerminalWorkspace.svelte`.
Checks: `vitest --project server` (321 pass in actions, tasks, terminal, projects/utils); `pnpm check` 0 errors (123 existing warnings, none new); `pnpm lint` exit 0 (prettier clean, eslint 0 errors, only the repo's existing prefer-const warnings on $props(), shadcn check passed).
Not run live: `CDP_PORT=9223 node .claude/qa/scripts/QA-326.mjs` on throwaway instance 2 (Command Prompt and WSL tabs): expect 0 spinners 10 s after `echo` in the input bar, the panel showing the "needs shell integration" text, and the echo output still appearing in the terminal. Also confirm a PowerShell and a Git Bash tab still list their blocks.
Other ids: none.

## Verification

2026-12-07, tauri (throwaway instance 2, vite from the worktree at `9a0647e3`, debug exe `D:\build\qa-exe-main`). **Verified.** Script: `QA-326-verify.mjs` in the main checkout (the probe of `QA-326.mjs`, shots renamed, plus the checks below); all pass, no console errors.

- Command Prompt and WSL: 0 spinners 10 s after two input-bar `echo` commands; "0 total" and "Command blocks need shell integration, which this shell does not have..."; both outputs appear in the terminal.
- PowerShell and Git Bash: both commands listed as finished blocks with their output, in the blocks view and after switching to the Terminal view and back.
- Seen once and not reproduced: a PowerShell block with no command title (`QA-326-after-powershell-terminal-view-bottom.png`); three later fresh tabs doing the same steps had the title. The fix does not change the code path for shells with hooks.
- Filed separately: QA-328 (black strip under the plain Terminal view; also in the before shot, so not from this fix).

Shots: `QA-326-after-command-prompt-blocks-panel.png`, `QA-326-after-wsl-blocks-panel.png`, `QA-326-after-powershell-blocks-panel.png`, `QA-326-after-git-bash-blocks-panel.png`.
