---
id: QA-313
title: "Typing `exit` in any shell tab: the History row output is the echoed command plus stray backslashes plus the Process exited banner, and the `exit` block spins forever"
status: verified
severity: minor
kind: bug
area: terminal (shell exit handling, blocks and history)
mode: tauri
found: 2026-12-05
---

## Use case

Finish a session by typing `exit` in a terminal tab, then look at the History panel and the Command Blocks.

## Steps

1. Terminal, any profile (Command Prompt, PowerShell, Windows PowerShell, Git Bash, WSL), History open.
2. Run `echo a`, then `exit` (input bar, or typed in the Terminal view).
3. Read the new `exit` row in History and the Blocks panel.

## Expected

The `exit` row shows the exit code and duration and no output (or the shell's real output), no control characters. The `exit` block ends (check mark or a "shell closed" state) instead of spinning.

## Actual

Same in all five shells, so not caused by the Git Bash fix:

- The stored output of the `exit` row is `exit\n\\\\\nProcess exited with code: 0` (Git Bash: `exit\n\\\\exit\nProcess exited with code: 0`; after a Ctrl+C the code reads 130, which is bash's real status). It contains the echoed command, two literal backslashes (the `\` of the `ESC \` terminators of the OSC 133 markers leaking through the exit path's output cleaner) and the app's own "Process exited" banner. The row shows it as `\\exit Process exit...` next to the duration.
- The `exit` block in the Blocks panel keeps its spinner after the shell is gone (never completed; 2 spinners on screen after `exit` in cmd, PowerShell, Git Bash, WSL, Windows PowerShell).

## Evidence

`.claude/qa/shots/QA-313-before-exit-block-per-shell-gitbash.png`, `.claude/qa/shots/QA-313-before-gitbash-exit-block-spins-and-stray-backslash.png` (spinning `exit` block, History row `\\exit Process exite...`). Script output per shell: `exit row: [[0,420,"exit\n\\\\\nProcess exited with code: 0"]]; spinners after exit: 2` for cmd.exe, powershell.exe, wsl.exe, Windows PowerShell and `bash.exe`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-313-exit-row-per-shell.mjs` (opens one tab per shell, runs two echoes then `exit`, prints the exit row and spinner count, closes the tab; PowerShell Core is dead, see QA-314, and is reported as `[null,0,""]`). Single Git Bash probe: `QA-313-gitbash-exit-row-output.mjs "<tab title>"`.

## Fix

Root cause (two parts, both on the process-exit path, which is how a shell that ends records its last command): (1) `stripAnsiCodes` ended an OSC sequence at `ESC` alone, so the `\` of each marker's `ESC \` terminator stayed in the text (two markers, two backslashes); (2) `TerminalService.subscribeToOutput` appended every chunk to the tracked command's output, including the exit event's own "Process exited with code" line, and the shell's echo of the typed command stayed in front.

The spinning `exit` block no longer reproduces: `commandBlockStore.endProcess` and `commandHistoryStore.settleProcess` (fa36310f, 4125f1a9, QA-337) close what a dead shell left running. Live, after `exit`: 0 spinning blocks in Git Bash, Command Prompt, PowerShell, Windows PowerShell and WSL.

Fix: the OSC regex takes `BEL` or the whole `ESC \` (plus a stray `ESC \` pass); the exit event is not added to command output; `dropCommandEcho` takes the echoed command off the front of the cleaned output before the row is recorded.

Files: `src/lib/domains/terminal/utils/textUtils.ts`, `src/lib/domains/terminal/services/terminalService.ts`, tests `textUtils.test.ts` (new) and `terminalService.test.ts`. Commit 3915bd5a.

Checks: `npx vitest run src/lib/domains/terminal` 267 passed; eslint --max-warnings 0 and prettier --check on the four files clean; `pnpm check` 0 errors, 0 warnings. Live (dev:web, input bar): `exit` row output is empty in Command Prompt and Windows PowerShell, and the shell's own text in Git Bash ("exit", bash prints it) and WSL ("logout"). Not run: PowerShell Core (dead, QA-314); the Terminal-view (xterm) typing variant of `exit`, which takes the same paths.

Review residuals (a reviewer read 3915bd5a; no high or medium findings, nothing blocks the commit):

- `dropCommandEcho` (`textUtils.ts`) drops the echo only when it is exactly the first output line. It stays for a multi-line command, for an echo that wraps past the terminal width, and for a prompt-prefixed echo (`PS C:\> exit`), so the symptom can remain in those cases. It never mangles output; the one real-output loss is a quine such as `cat f` where `f`'s first line is `cat f` and the shell does not echo. Fix if wanted: compare against the prompt-stripped first line.
- The bare `]\d+;[^\x07\x1b]*` fallback in the OSC regex (`textUtils.ts:22`, older than this fix) swallows everything up to the next ESC or BEL: `a[1]2;ok\nmore lines` becomes `a[1`. No ReDoS risk (1M-character inputs ran in 31 ms or less). Fix if wanted: stop the fallback at `\n`, as `outputParser.ts:72` does.
- The "Process exited" banner is gone from the History row only; the Terminal view and the coder terminal still show it.

## Verification

Verified. # QA-313 `exit` row has stray backslashes and banner, and the exit block spins

- Date: 2026-12-18
- Mode: dev:web (http://localhost:1420, daemon 18421) in headless Edge via Playwright. Not the Tauri window. Fix under test: 3915bd5a (plus fa36310f/4125f1a9 for the spinner, per the issue's Fix).
- Scripts: `q313.mjs` (input bar), `q313x.mjs` (typed in the Terminal view), in the scratchpad `C:\Users\tanvo\AppData\Local\Temp\claude\s\086502835321\scratchpad`.

## What I ran

Per shell: New tab, History open, `echo qa313-a`, `echo qa313-b`, `exit` (input bar). Then read the stored `exit` row (`load_command_history`), checked it for a backslash or "Process exited", counted spinning `.command-block`s and any `animate-spin` on the page, and took a screenshot.

| shell | exit row [code, duration ms, output] | stray `\` or banner | spinning blocks / any spinner |
| ----- | ------------------------------------ | ------------------- | ----------------------------- |
| Command Prompt | [0, 1169, ""] | none | 0 / 0 |
| Windows PowerShell | [0, 493, ""] | none | 0 / 0 |
| Git Bash | [0, 11, "exit"] (bash's own text) | none | 0 / 0 |
| WSL | [0, 607, "logout"] (shell's own text) | none | 0 / 0 |

Before the fix every one of these read `exit\n\\\\\nProcess exited with code: 0` with 2 spinners. The History panel row shows a check, duration and no garbage in all four. Blocks panel for Git Bash and Windows PowerShell: the `exit` block has a check mark, not a spinner (cmd and WSL have no shell integration, so no blocks, as before).

Typed in the Terminal view (xterm) instead of the input bar (the coder did not run this): Git Bash exit row [0, "exit"], 1 exit row, no backslash or banner, 0 spinners. Command Prompt exit row [0, ""], 1 exit row, 0 spinners.

Screenshots: `QA-313-after-exit-commandprompt.png`, `QA-313-after-exit-windowspowershell.png`, `QA-313-after-exit-gitbash.png`, `QA-313-after-exit-wsl.png`, `QA-313-after-exit-typed-in-terminal-view-gitbash.png`, `QA-313-after-exit-typed-in-terminal-view-commandprompt.png`.

Console errors during the runs: none (the 503 gate noise filtered).

## Residuals

- PowerShell Core not run (dead, QA-314, as instructed).
- Observation, not filed: in Command Prompt, a command typed into the Terminal view (`echo qa313x-b`) did not get a History row, while `exit` did. cmd has no shell integration (the Blocks panel says so) so this is probably the old behaviour, but I did not compare against the pre-fix build.
- Observation: the Windows PowerShell `exit` block in the Blocks list has no duration badge (the other blocks do); the History row has 493ms. Cosmetic.
- A transient "Portal's dev app stopped" gate dialog (see QA-311 notes) interfered with some runs; scripts wait it out.

## Cleanup

Tabs closed, shells I started killed by tab id; no leaks.
