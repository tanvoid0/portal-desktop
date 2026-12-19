---
id: QA-396
title: 'One-shot agent commands (executeAgentCommand) take 2.7 to 20 s even for `echo`'
status: open
severity: minor
kind: perf
area: coder/terminal
mode: tauri window (CDP)
found: 2026-12-19
---

## Use case

The coder agent runs a short shell command through `executeAgentCommand`.

## Observed

Batch 12 (`qa-batch-12-notes\D.md`), real Tauri window over CDP: 8 calls (5 echoes, `exit 0`, a failing command, a nonexistent command) all resolved, each in 2.7 to 20 s.

## Where the time likely goes (not measured)

- `runOneshotPty` in `src/lib/domains/coder/services/coderTerminalCoordinator.ts` learns that a command ended by polling `getProcessExitCode` every `EXIT_POLL_MS` (2000 ms) and then waits `EXIT_POLL_GRACE_MS` (500 ms). That alone gives a floor of about 2.5 to 3 s, which matches the 2.7 s low end.
- The 20 s end is not explained by the poll: suspect shell start-up (pwsh profile) or the PTY spawn. Needs timing at spawn, first output and exit.

## Next

Time the three phases. If the poll is the floor, listen for the process-exit event instead (keep the poll as a fallback), and re-test the QA-394 hang path.
