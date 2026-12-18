---
id: QA-322
title: The coder agent's oneshot terminal command returns its result with raw ConPTY control sequences in it
status: verified
severity: minor
kind: bug
area: coder (coderTerminalCoordinator runOneshotPty)
mode: tauri
found: 2026-12-06
---

## Use case

An agent thread runs a terminal command in a `oneshot` coder tab (`executeAgentCommand` -> `runOneshotPty` in `coderTerminalCoordinator.ts`) and gets the command's output back as the tool result, which the agent (a model) reads. Reachable since QA-321: before it the call never finished.

## Steps

1. Dev instance 2 on the QA-321 fix build, Terminal page open.
2. `CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25` (path 2 = what `runOneshotPty` does for `echo qa309-hello`), or `CDP_PORT=9223 node .claude/qa/scripts/QA-321-live-coder-mounted.mjs` (same, with the coder tab's xterm mounted).
3. Read the `result` string the call resolves with.

## Expected

The command's output as text, for example `qa309-hello` (plus the exit line the app adds).

## Actual

The result is the raw PTY stream. Besides the text it carries ConPTY's start and end control sequences, the shell's window-title OSC and a cursor-show:

```
"\u001b[?9001h\u001b[?1004h\u001b[m\u001b]0;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\u0007\u001b[?25hqa309-hello\r\n\nProcess exited with code: 0\n\u001b[?9001l\u001b[?1004l"
```

About 100 characters of control bytes around a 11 character output, on every command, which the agent has to read past (and which `buffer.trim()` does not remove). The same stream is what the xterm turns into pixels, so nothing looks wrong on screen; only the text that is handed back to the agent (and `mirrorCommandOutput`) is affected. A command that prints colour adds its own SGR codes on top.

## Evidence

Console output of `QA-321.mjs`, path 2 (all three runs of 2026-12-06 have the same prefix and suffix), and of `QA-321-live-coder-mounted.mjs` (`executeAgentCommand: ... result=...`): `.claude/qa/scripts/QA-321-live-run-results-2026-12-06.txt`. No screenshot (the problem is in a returned string).

Where in the code: `runOneshotPty` appends every `output.content` to `buffer` and resolves with `buffer.trim()` (`src/lib/domains/coder/services/coderTerminalCoordinator.ts`, the `subscribeProcessOutput` callback); nothing strips CSI/OSC sequences. The interactive path (`runInInteractive`, `session.outputBuffer`) hands back the same kind of raw buffer; not looked at live.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25` (look at the `result` field of line 2).

## Fix

Root cause: `runOneshotPty` resolved with the raw accumulated PTY buffer and `runInInteractive` with `session.outputBuffer.slice(startLen)`. Nothing removed CSI or OSC sequences (`buffer.trim()` does not), and the raw text also went into `mirrorCommandOutput`.

Fix: new `src/lib/domains/coder/utils/terminalText.ts` exports `stripTerminalControl`. It builds on `toTerminalText` in `$lib/domains/actions/runOutput` (CSI, SGR, 2-byte escapes, CRLF, `\r` redraws) and adds OSC, DCS, APC, PM and SOS (ended by BEL or ST, or cut by a new ESC), a trailing partial sequence and leftover control characters. `coderTerminalCoordinator.ts` applies it to the agent result and to the mirror text in both paths. The chunks are joined first, so a sequence split across chunks is handled. The xterm still receives the raw chunks through `ref.write(output.content)`.

Files: `src/lib/domains/coder/utils/terminalText.ts` and `terminalText.test.ts`, `src/lib/domains/coder/services/coderTerminalCoordinator.ts` and `coderTerminalCoordinator.test.ts` (new). Commits 9b342729 and cb7d559a (the chunk test now asserts a prefix property instead of restating its input).

Checks: vitest on the new tests plus `runOutput.test.ts` 27 passed (terminalText 11); eslint `--max-warnings 0` and prettier on the four files; `pnpm check` 0 errors, 0 warnings; `pnpm lint` exit 0. The coordinator test feeds the recorded ConPTY stream, split mid-sequence, into `executeAgentCommand` and gets `qa309-hello\n\nProcess exited with code: 0`, with the raw chunks still going to the xterm.

Known limit: it removes backspace and cursor-move sequences instead of applying them, so a PSReadLine or progress-bar redraw can come out concatenated. The interactive path is covered only by the same helper.

## Verification

Verified. # QA-322 Coder oneshot terminal command returns raw ConPTY control sequences

- Date: 2026-12-18
- Mode: dev:web (http://localhost:1420, daemon 18421) in headless Edge via Playwright. Not the Tauri window. Fixes under test: 9b342729 + cb7d559a (the second is a unit test only). Scripts `q322.mjs` and `q322b.mjs` in the scratchpad `C:\Users\tanvo\AppData\Local\Temp\claude\s\086502835321\scratchpad`.
- Reachability: no screen of the app reaches `runOneshotPty` (it needs an agent tool call). It is reachable from the page the way QA-321.mjs did it: `import('/src/lib/domains/coder/...')` through vite in the browser page, creating a `oneshot` coder tab and calling `executeAgentCommand` (the same code path, real backend over HTTP/WS, no AI call). No screenshot: the result is a returned string.

## Results (resolved calls; each ran in a fresh PowerShell via the backend, ~2.05 s)

| command | result string | control chars / ESC / CR |
| ------- | ------------- | ------------------------ |
| `echo qa322-hello` | `"qa322-hello\n\nProcess exited with code: 0"` | 0 / no / no |
| `Write-Host 'qa322-green' -ForegroundColor Green; Write-Output 'qa322-plain'` | `"qa322-green\nqa322-plain\n\nProcess exited with code: 0"` | 0 / no / no |
| `echo ([char]27 + '[31mqa322-red' + [char]27 + '[0m')` (raw SGR from the command) | `"qa322-red\n\nProcess exited with code: 0"` | 0 / no / no |
| `Write-Output 'qa322-bad'; exit 3` | `"exit 3\nqa322-bad\n\nProcess exited with code: 3"` | 0 / no / no |
| `dir qa322-no-such-file` | `"exit 1\ndir : Cannot find path ... \nProcess exited with code: 1"` (error text, wrapped lines kept) | 0 / no / no |

Before the fix `echo qa322-hello` returned `"\u001b[?9001h\u001b[?1004h\u001b[m\u001b]0;...powershell.exe\u0007\u001b[?25hqa322-hello\r\n\nProcess exited with code: 0\n\u001b[?9001l\u001b[?1004l"`. Now the mode toggles, title OSC, cursor-show, SGR colours and CRs are gone; the `exit N` prefix for non-zero codes (existing behaviour) is intact. All 13 resolved calls over 6 runs had zero control characters.

## Residual worth a look (not caused by this fix, not filed)

In dev:web a oneshot call sometimes never resolves: the backend process ends (`get_terminal_processes` shows `exited`, exit code 0, for the oneshot tab) but the page never gets the exit event, so `executeAgentCommand` hangs until the 20-60 s timeout I put around it. 6 of 19 calls hung, mostly the first one or two in a fresh page (in two runs only the first call hung and the rest finished in ~2 s; in two runs the first two hung, one of them after a 30 s idle wait; in the last two runs 7 of 7 finished). No gate dialog and no console error at those moments in the run where I checked. This is the QA-321 area (exit event vs subscribe race, or the browser event socket losing a message), and the stripping in 9b342729 only runs on the exit event, so a hang means the agent never gets a result at all. In the Tauri window (Tauri events, the QA-321 test bed) it may not happen; I could not test that. Suggest the owner or the coder run `q322b.mjs 'echo a' 'echo b' 'echo c'` style calls in the window, or I can file it as a new issue if the lead wants.

## Not covered

- `runInInteractive` (the interactive coder tab path, which also got `stripTerminalControl`): it needs a mounted coder xterm; not run.
- Colour output from a native executable (only PowerShell `Write-Host` and a raw ESC string were tried).

## Cleanup

Oneshot processes had exited; any live shell I started was killed by tab id; no leaks.
