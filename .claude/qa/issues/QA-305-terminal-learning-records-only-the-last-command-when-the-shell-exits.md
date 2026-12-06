---
id: QA-305
title: "Learning records Terminal commands only when the shell exits, and only the last one typed (usually \"exit\"), not the commands you run"
status: fixed
severity: minor
kind: bug
area: learning / terminal
mode: tauri
found: 2026-12-05
---

## Use case

Learning is On. I run commands in the Terminal; the Learning page says Portal records "the commands you run in the Terminal" and lists them under Learned > Terminal commands.

## Steps

1. Settings > Learning: learning On. Note "Learned (N) / Activity (M)".
2. Terminal: run `echo QA-305 first-command`, then `echo QA-305 second-command` (same tab, same page).
3. Open Settings > Learning: counts and rows unchanged, no row mentions either echo.
4. Back in the Terminal run `exit`; wait a few seconds. Activity goes up by one and the Learned list shows `You ran "exit" in the Terminal`.

## Expected

Each command you run is learned when it finishes (or at least a commands history that contains the commands, not only the shell's last line).

## Actual

`TerminalSession.svelte` `handleCommandSubmit` calls `TerminalService.startCommandTracking(command, tabId)`, which overwrites a single `currentCommand` slot; the only caller of `completeCurrentCommand` (the one that calls `patternCollector.collectCommandPattern`) is `TerminalService.handleProcessExit` in `terminalService.ts`, i.e. when the shell process ends. So no command is learned while the shell runs, every command but the last is lost, and the one that is learned is typically `exit`. With learning Off the same sequence records nothing (QA-283 gate works). The "How learning works" card and the Level copy ("Remembers Terminal commands") promise more than this.

## Evidence

`.claude/qa/shots/QA-305-before-terminal-learning-records-exit-not-the-command-2.png` (Learned list: `You ran "exit"`, no echo rows); script output above (Activity 5 -> 6 only after the exit, Learned unchanged by the echoes).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-305-terminal-learning-only-last-command-at-shell-exit.mjs` (needs learning On; runs the commands and `exit` in the Terminal; `PORTAL_RPC_PORT` for another instance). Related: QA-304 (history is saved at the same moment and fails). Fix direction: complete the tracked command when its block finishes (OSC 133 block end / exit code) instead of at process exit, or fix the copy.

## Fix

Root cause: learning ran only in `completeCurrentCommand` (shell process exit); the per-command end report added for history (`recordCompletedCommand`, QA-304) never learned.

- `terminalService.ts`: `recordCompletedCommand` now learns each command the shell reports as ended, with its own exit code. The exit path learns only a command that was never reported, so nothing is learned twice.
- Shells with integration (PowerShell, bash, zsh) are covered. Shells without it (cmd.exe) have no end-of-command signal and still learn only at process exit: filed as QA-360.
- A typed `exit` is still learned once when the shell ends (it is never reported as finished).

Scope grew with this: commands typed straight into the terminal are learned too, not only those sent from the command bar, in every shell with integration (container sessions included). So a filter went in as a separate commit, and it is best-effort, by shape:

- `LearningService` stores nothing (not even a masked copy) when a pattern, event or preference looks like it holds a credential: `*TOKEN|KEY|SECRET|PASSWORD*=` and `password=` style assignments, `--password`/`-Token` style flags, `Authorization:` headers, `user:pass@` URLs, known key shapes and private key blocks, and the password flags of mysql (`-pX`), `docker login`, sshpass, redis-cli, mongo, sqlcmd and `curl -u user:pass`.
- Not recognised, for example: a secret given as a plain argument, another tool's own flag (`gh secret set X --body …`), or a secret in a variable with an ordinary name.
- A command typed with a leading space is not learned. Gap: one pasted into bash, or recalled from history there, is reported without the space and is learned.
- The rules are the log's redaction rules (`utils/logger.rs`), so logs redact the same new shapes.

Files: `src/lib/domains/terminal/services/{terminalService.ts,terminalService.test.ts}`; filter: `src-tauri/portal-core/src/{utils/logger.rs,domains/learning/services/learning_service.rs}`, `src/lib/domains/learning/services/{patternCollector.ts,learningService.ts}`, `src/lib/domains/terminal/components/{ai/CommandInput.svelte,core/TerminalSession.svelte}`.

Checks: vitest `terminalService.test.ts` (learned on report, each command with its outcome, not again at exit), `patternCollector.test.ts` (leading space), portal-core `commands_holding_a_credential_are_not_stored` and `ordinary_commands_are_still_learned`, `pnpm check`, eslint and prettier on the touched files. Not run live.

## Verification

<!-- qa-tester -->
