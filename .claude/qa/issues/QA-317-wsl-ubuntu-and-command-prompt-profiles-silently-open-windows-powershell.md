---
id: QA-317
title: "The WSL, Ubuntu and Command Prompt profiles silently open Windows PowerShell (frontend swaps any shell without hooks for the workspace default)"
status: verified
severity: major
kind: bug
area: terminal (profiles, resolveSessionSettings.ts)
mode: tauri
found: 2026-12-05
---

## Use case

Open the Terminal, pick "WSL" (or "Ubuntu", or "Command Prompt") in the profile dropdown and click New tab, to get a Linux shell (aliases like `ll`, `~/.bashrc`, coloured PS1) or cmd.

## Steps

1. Terminal, profile dropdown, "WSL", New tab. Open the Terminal view.
2. Type `$PSVersionTable.PSEdition`. Repeat for "Ubuntu" and "Command Prompt".

## Expected

A WSL / Ubuntu / cmd shell: a Linux prompt (`user@host:~$`) or `C:\Users\...>`, and `ll` or `ver` work.

## Actual

All three tabs show `PS C:\Users\tanvo>` and answer `Desktop` (Windows PowerShell). The tab bar keeps the Linux icon and the tab's stored `shell` says `wsl.exe` / `Ubuntu` / `cmd.exe`, so nothing tells the user. Process tree of the app confirms it: the WSL tab's shell is a `powershell.exe -NoLogo -NoProfile -NoExit -Command ". ...portal_osc133_dev_ps_*.ps1"`; no `wsl.exe` and no `cmd.exe` is started (the only `wsl.exe` processes are Docker Desktop's). `ll` and `cmd`-only commands fail with PowerShell errors.

Cause: `src/lib/domains/terminal/utils/resolveSessionSettings.ts` `resolveSessionSettings()`: `if (!shellSupportsIntegration(shell) && shellSupportsIntegration(workspaceShell)) shell = workspaceShell;` and `INTEGRATION_FAMILIES = {powershell, pwsh, zsh, bash}`. wsl, cmd and the Ubuntu profile have no hooks, so they are replaced by the workspace default (PowerShell). The comment says it exists to upgrade stale `cmd.exe` project tabs, but it also overrides an explicit choice in the profile dropdown. The Rust side (`create_process`) would start `wsl.exe` / `cmd.exe` correctly; it is never asked to. Not part of the QA-307/308 change (frontend, and it is the same on main); earlier "Command Prompt tab" and "WSL tab" verification passes in QA-304 / QA-308 therefore exercised PowerShell, not cmd or WSL.

This is a product call as well as a bug: if blocks/History need hooks, the tab should still start the shell the user picked (without blocks, as `shellSupportsIntegration` implies) or the profile list should not offer shells it cannot open. Filed as a bug because the UI shows the opposite of what happens.

## Evidence

`.claude/qa/shots/QA-317-before-wsl-profile-opens-powershell.png`, script output below. Earlier shots from the same finding: `QA-308-pass2-after-profile-wsl-which-bash.png`, `QA-308-pass2-after-profile-ubuntu-which-bash.png`.

```
Command Prompt: tab.shell=cmd.exe; screen: ["PS C:\Users\tanvo> $PSVersionTable.PSEdition","Desktop", ...] -> IT IS WINDOWS POWERSHELL
WSL: tab.shell=wsl.exe ... -> IT IS WINDOWS POWERSHELL
Ubuntu: tab.shell=Ubuntu ... -> IT IS WINDOWS POWERSHELL
```

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-317.mjs`

## Fix

**Root cause.** `resolveSessionSettings()` swapped any tab shell without OSC 133 hooks (wsl, cmd, a WSL distro profile) for the workspace default, PowerShell. The tab recorded `wsl.exe` / `cmd.exe`, the icon followed it, and Portal started PowerShell. Two things sat behind it: `ProjectTerminal` did the same swap in the store (`projectTabNeedsMigration`, and `migratedProjectTabFields` overwrote a recorded shell whenever only the folder was stale), and the Windows Terminal "Ubuntu" profile reaches Portal as the bare name `Ubuntu`, which the Rust side cannot start (it would answer "not a recognised shell" once the swap was gone).

**Product call (owner, 2026-12-06):** start the shell the user picked. A shell without hooks loses the blocks view only (`TerminalSession` starts it in the plain Terminal view). The "stale default" exception was dropped, not narrowed: a persisted `cmd.exe` tab cannot be told from a deliberate Command Prompt pick, and the swap dates from v0.2.3. A tab with **no** recorded shell still gets the workspace default, and a project tab with no shell or a stale folder is still migrated, keeping any shell it records.

**Changes.**

- `src/lib/domains/terminal/utils/resolveSessionSettings.ts`: the swap is gone; `projectTabNeedsMigration(tab, projectId, projectPath)` (no shell argument) migrates only a missing shell or a stale folder; `migratedProjectTabFields(tab, ...)` keeps the recorded shell.
- `src/lib/domains/terminal/components/ProjectTerminal.svelte`: new call shapes.
- `src/lib/domains/terminal/utils/terminalProfiles.ts` (new): `windowsTerminalProfileCommand()`. A profile with a `commandline` is used when it starts a shell Portal knows; a WSL distro profile (`source: Microsoft.WSL`) becomes `wsl.exe -d <name>`; the PowerShell Core profile becomes `pwsh.exe`; anything else returns `null`.
- `src/lib/domains/terminal/components/TabBar.svelte`: uses it, so **profiles Portal cannot start are no longer offered**: Azure Cloud Shell and the "Developer Command Prompt / PowerShell for VS" profiles, which used to open PowerShell too. The skipped ones are logged at debug level.
- `src-tauri/portal-core/src/domains/terminal/manager.rs`: `wsl_distro_args()` passes `-d <name>` (or `--distribution`) on to `wsl.exe`, for interactive tabs and for oneshots. Only plain names (`[A-Za-z0-9][A-Za-z0-9._-]*`) are accepted; a `-d` with no name or a bad one is an error instead of the default distribution.
- `useXtermSession.ts` `showStartError()` and `components/core/Terminal.svelte`: when the shell cannot be started, the reason is now written **inside the terminal** (red, control bytes stripped) next to the existing log line. This matters for tabs saved before this fix: the old dropdown stored the bare profile name (`tab.shell=Ubuntu`, also Azure Cloud Shell and the VS prompts), which used to open PowerShell silently and now fails in the backend; without this such a tab was a blank screen with the error only in the console. The user closes it and opens a new one from the profile menu. (QA-318 still covers typing into such a dead tab.)

**Checks.** `pnpm check` 0 errors, `pnpm lint` 0 errors (existing warnings only; the changed files add none), vitest `src/lib/domains/terminal` 161 passed (new: `resolveSessionSettings.test.ts`, `terminalProfiles.test.ts`, three cases in `useXtermSession.test.ts`), `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml domains::terminal::manager` 42 passed (new: `a_wsl_profile_keeps_its_distribution`, `a_wsl_distribution_must_be_a_plain_name`), rustfmt clean.

**Limits.** There is no dropdown profile for a non-default distro on this machine, so the `-d` check below adds a tab that records `wsl.exe -d docker-desktop` to the saved terminal state instead of picking it from the menu. Saved tabs that record the bare name `Ubuntu` are not migrated to `wsl.exe -d Ubuntu`: the app cannot know a bare name is a WSL distro, so they show the start error instead.

**Related, not fixed:** QA-324 (the `powershell_ise` entry). Not touched: QA-314 (the "PowerShell Core" tab is dead).

## Verification

**qa-tester, 2026-12-06, mode tauri.** Throwaway instance 2: debug exe copied from `D:/build/cargo/portal-desktop-qa317` (built 20:14; its bytes contain "is not a valid WSL distribution name", a string only the new `wsl_distro_args` code has, and `src-tauri` has no commits after `db9a26f5`, so the exe carries the fix), `agent-platformd.exe` beside it, vite from `D:\projects\portal-desktop` at `main` 8f74ba69, rpc 18422, CDP 9223, data dir `...dev.instance-2`. Nothing else was reachable on those ports before the start.

- `CDP_PORT=9223 node .claude/qa/scripts/QA-317.mjs`: OK, no console errors. Dropdown: `Command Prompt, PowerShell, powershell_ise, PowerShell Core, Git Bash, WSL, Windows PowerShell, Ubuntu` (no Azure Cloud Shell, no "Developer ... for VS"). Command Prompt (tab.shell `cmd.exe`): `ver` answers `Microsoft Windows [Version 10.0.26300.9974]` at a `C:\Users\tanvo>` prompt. WSL (`wsl.exe`): `uname -s` answers `Linux` at `tan@Zenbook:/mnt/c/Users/tanvo$`. Ubuntu (`wsl.exe -d Ubuntu`): `distro=Ubuntu`. Shot: `QA-317-after-wsl-profile-opens-wsl.png`.
- Process tree, not just the screen (`EXE_PID=<instance exe pid> node .claude/qa/scripts/QA-317-verify.mjs`, new, mine; OK): each new tab starts exactly its own shell under the instance exe. Command Prompt: `cmd.exe /k`, no PowerShell. WSL: `wsl.exe` (two processes), no PowerShell. Ubuntu: `wsl.exe -d Ubuntu` (two), no PowerShell. PowerShell: `powershell.exe -NoLogo -NoProfile -NoExit -Command ". '...portal_osc133...'"`, blocks input bar present, `echo qa317-ok` ran, "Command Blocks 1 total". Git Bash: `bash.exe --noprofile --rcfile ...portal_osc133...`, input bar present, command ran, 1 block. Shots: `QA-317-after-powershell-tab-unchanged.png`, `QA-317-after-git-bash-tab-unchanged.png`.
- `CDP_PORT=9223 node .claude/qa/scripts/QA-317-wsl-distro.mjs` (it timed out once waiting for the tab after a reload while the machine was at 90 percent RAM, then passed on two reruns): a saved tab recording `wsl.exe -d docker-desktop` opens docker-desktop (`distro=docker-desktop`, prompt `docker-desktop:/tmp/docker-desktop-root/...#`; `QA-317-wsl-d-docker-desktop-2.png`). A tab recording `wsl.exe -d Ubuntu;calc` is refused: the terminal says "Could not start the shell: `Ubuntu;calc` is not a valid WSL distribution name" (`QA-317-wsl-d-bad-name-2.png`). A tab saved with the old bare name `Ubuntu` shows, in red inside the terminal, "Could not start the shell: `Ubuntu` is not a recognised shell / Close this tab and open a new one from the profile menu." instead of a blank tab (`QA-317-legacy-ubuntu-tab-says-why-2.png`). The matching console errors are logged, expected.
- Neighbourhood: input bar in Command Prompt and WSL tabs reaches the shell (`QA-317-verify-input-bar.mjs`, `echo` answered; `QA-317-after-command-prompt-input-bar.png`, `QA-317-after-wsl-input-bar.png`).
- Result: gone, verified. One new problem seen on the way (Command Blocks panel for hook-less shells) is filed separately as QA-326; typing into a dead tab stays QA-318, and QA-314 / QA-324 (PowerShell Core, powershell_ise entries) are still listed in the dropdown as the fix notes say.

Not tested: a tab created from the real WSL "Ubuntu" profile on a machine with a second distribution in the dropdown (none here; the `-d docker-desktop` tab stands in, as the fix notes say), and a persisted old `cmd.exe` project tab (now opens cmd by the owner's call).

**coder's own pre-check, kept as written:**

2026-12-06, mode tauri, throwaway instance 2 (debug exe from main's Rust at QA-320, vite from this branch's worktree on 1420; exe, vite, `agent-platformd`, data dir `...dev.instance-2`, its keychain entry and the webview folder removed afterwards). `CDP_PORT=9223 node .claude/qa/scripts/QA-317.mjs` (rewritten to assert the fixed behaviour): the dropdown is `Command Prompt, PowerShell, powershell_ise, PowerShell Core, Git Bash, WSL, Windows PowerShell, Ubuntu` (no Azure Cloud Shell, no VS developer prompts). Command Prompt answers `ver` with `Microsoft Windows [Version 10.0.26300.9974]` at a `C:\Users\tanvo>` prompt. WSL answers `uname -s` with `Linux` at `tan@Zenbook:/mnt/c/Users/tanvo$`. Ubuntu (tab shell `wsl.exe -d Ubuntu`) answers `distro=Ubuntu`. No console errors. Regression: the PowerShell and Git Bash tabs still open their shell with the blocks input bar and run a command. Shot: `.claude/qa/shots/QA-317-after-wsl-profile-opens-wsl.png`.

Second pass, same day, with a debug exe **built from this branch** (`cargo build` in `src-tauri`, target dir `D:/build/cargo/portal-desktop-qa317`; same teardown). `CDP_PORT=9223 node .claude/qa/scripts/QA-317-wsl-distro.mjs`: a tab that records `wsl.exe -d docker-desktop` (a non-default distro) opens it and answers `distro=docker-desktop` (`QA-317-wsl-d-docker-desktop.png`); a tab that records `wsl.exe -d Ubuntu;calc` is refused by the backend and the terminal says "Could not start the shell: `Ubuntu;calc` is not a valid WSL distribution name" (before the on-screen message it was blank: `QA-317-wsl-d-bad-name-before-blank.png`, after: `QA-317-wsl-d-bad-name-after-says-why.png`); a tab saved with the old bare name `Ubuntu` says "`Ubuntu` is not a recognised shell" (`QA-317-legacy-ubuntu-tab-says-why.png`). Status stays `fixed` until a qa-tester re-runs it.

<!-- lead, 2026-12-06: the verification re-run overwrote five tracked shots that carry the coder's original names (QA-289-after-cancelled-filter-points-at-archive, QA-289-after-cancelled-task-says-archive, QA-317-after-wsl-profile-opens-wsl, QA-317-legacy-ubuntu-tab-says-why, QA-317-wsl-d-docker-desktop). The originals were restored from git; the tester's versions are saved as <name>-verify.png. Where this section cites one of those names, the -verify copy is the tester's evidence. -->
