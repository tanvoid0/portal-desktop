---
id: QA-321
title: Shells started without an xterm never start on Windows: the coder agent's terminal command hangs forever (script runner path too)
status: fixed
severity: major
kind: bug
area: terminal / coder (runOneshotPty) / custom_scripts (scriptRunner)
mode: tauri
found: 2026-12-06
---

## Use case

An agent thread runs a terminal command (`executeAgentCommand` in `coderTerminalCoordinator.ts`), or a custom script is run through the script runner state (`scriptRunner.svelte.ts`), on Windows.

## Steps

1. Dev instance 2 (any build; seen on the QA-309 fix build and on main f18143a8), Terminal page open.
2. `CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25` (it imports the app's own modules in the page: no UI route reaches either path directly, see Notes).
   - Path 1 = what `scriptRunner.svelte.ts` `handleRun` does: `TerminalService.createProcess(tabId, { shell: 'bash', working_directory: '/home/tan' })`, subscribe, `sendInput('echo qa309-$((40+2))\n')`.
   - Path 2 = what `runOneshotPty` does for an agent command: `executeAgentCommand({ command: 'echo qa309-hello', terminalId: <oneshot tab> })`.

## Expected

The command starts, prints its output and finishes (or fails with an error).

## Actual

Both hang until the 25 s limit of the script; the command never runs and nothing is shown:

- Path 1: the only output received is `ESC[6n` (ConPTY's cursor-position query). The shell, `C:\Program Files\Git\bin\bash.exe`, sits at **1 thread, 25 handles, no child** (a healthy Git Bash is 4 threads, 90 handles and a child).
- Path 2: `executeAgentCommand` never resolves (the script printed `__TIMEOUT__` after 25 s and aborted it); the process is `powershell.exe` at **1 thread, 25 handles, no child**. `runOneshotPty` has no timeout of its own, so an agent tool call that lands here waits until the user cancels.

Cause, proven live: nothing answers the query. Sending the reply by hand to the stalled script-runner shell (`QA-309-live-noxterm-answer-unblocks.mjs`: `send_terminal_input` with `\x1b[1;1R` after 6 s) starts it within about 1 s (Git Bash 4 threads, 90 handles, 1 child) and the queued command prints `qa309-42`. This is the same stall as QA-309; the QA-309 fix only covers terminal tabs, because only an `XtermSession` answers the query (see `## Fix` > "Not covered" in QA-309). Also on the control build (no fix): same two hangs, same 1 thread / 25 handles, so the fix neither causes nor changes it.

## Notes

- `ScriptRunner` (`custom_scripts/components/ScriptRunner`) is exported from `custom_scripts/index.ts` but no route or component mounts it (grep), so path 1 is not reachable from a screen today; it breaks as soon as something mounts it. The coder oneshot path is reachable when an agent runs a command in a `oneshot` tab, or when the interactive tab's xterm is not mounted within `REF_WAIT_MS` (1500 ms) and the coordinator falls back to `runOneshotPty`.
- Not tested live: the stray `^[[1;1R` described in QA-309 `## Fix` (the oneshot's output is written into the coder tab's mounted xterm with `ref.write`, which would answer the query into the interactive shell). It needs a coder tab whose xterm is mounted while the oneshot runs, which the page driving above could not set up.
- Terminals created over RPC on the daemon (no webview) are in the same class; not tried.
- Design call, from QA-309 `## Fix`: answer `ESC[6n` with `ESC[1;1R` in the Rust reader thread and strip it from the stream the first time it appears, so no shell depends on a webview (loses the real cursor position that `INHERIT_CURSOR` exists for, so a tab's xterm would start at 1;1), or answer only for processes that have no xterm (for example a flag on `create_terminal_process` that the oneshot and script callers set), keeping the tab behaviour as is.

## Evidence

Script output (fix build):

```
1. script runner path: {"finished":false,"ms":20233,"out":"\u001b[6n"}
   OS view: pid 49784 bash.exe: 1 threads, 25 handles, 0 child(ren)
2. coder oneshot command: {"finished":false,"ms":20001,"result":"__TIMEOUT__"}
   process ... echo qa309-hello running | OS view: pid 39592 powershell.exe: 1 threads, 25 handles, 0 child(ren)
```

Control build: the same lines with pids 19484 and 15088. Answer test: `{"finishedBeforeReply":false,"finishedAfterReply":true,"msAfterReply":1053}`. No screenshot: the hang has no UI (that is part of the problem, QA-318 asks for a visible state).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25` and `CDP_PORT=9223 node .claude/qa/scripts/QA-309-live-noxterm-answer-unblocks.mjs`.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

Fixed in code on branch `fix/qa-321-answer-cursor-query-in-rust`. Not run in the live app (the coder cannot); the unit tests and the real-ConPTY tests ran, the live checks are for the tester.

**Root cause (one line).** `portable-pty` creates the ConPTY with `PSEUDOCONSOLE_INHERIT_CURSOR`, so conhost's first output is `ESC[6n` and the shell does not start until something answers `ESC[row;colR`; the app only had an `XtermSession` do that, so every process started without an xterm (coder agent command, script runner, RPC-created terminals) stayed at 1 thread, 25 handles forever.

### Design: the Rust reader thread answers it, for every process (not a per-consumer flag)

The PTY reader thread (`pump_pty_output` in `manager.rs`) writes `ESC[1;1R` to the PTY the first time it sees conhost's query and removes those 4 bytes from the stream before the shell-integration parser and `terminal-output`. Why this and not a flag that the oneshot and script callers set on `create_terminal_process`: the dependency on a webview is the bug, so one place (the only `openpty` in the code base) fixes every present and future caller, daemon RPC included, with no new parameter on `create_terminal_process` or `/rpc`, and the frontend needs no change. What it costs: `INHERIT_CURSOR` exists to carry the terminal's cursor position into conhost; it is now always 1;1. A tab's xterm is fresh at 1;1 (the same answer it gave before, proven live in QA-309), and nothing else read the position.

**The rule for "this is the startup query"** (`startup_cursor_query.rs`, a byte state machine, no allocation after it is done): an `ESC[6n` is conhost's only while everything seen so far from the process consists solely of escape sequences (CSI, OSC/DCS strings up to BEL or ST, `ESC` plus intermediates, two-byte escapes). The first printable byte, newline, other control byte or byte >= 0x80 outside a sequence closes the window for good, and so does the first answered query. Every later `ESC[6n` passes through untouched. Bytes of a sequence that could still become the query are held back only while the window is open and only as `ESC`, `ESC[` or `ESC[6` (at most 3 bytes); the next byte decides, a non-query is released in order before it, and EOF releases whatever is held. If the filter wrongly takes an application's query (a conhost that sends none, and an application whose first output is escape-only and a `6n`), the application still gets an answer (`1;1`), only not its real cursor, so the error direction does not hang anything. The filter exists only on Windows (`cfg!(target_os = "windows")`), unix PTYs are untouched.

**The writer.** `PtySessionResources.writer` is now `Arc<std::sync::Mutex<Box<dyn Write + Send>>>`; `send_input` locks it under the same sessions lock as before, the reader thread holds a `Weak` to it and never touches the sessions lock, so there is no lock order to get wrong and removing the session (kill, exit) still drops the writer. A failed reply write, a poisoned lock or an already closed session is logged with `eprintln!` (portal.jsonl: `PTY <id>: could not answer the startup cursor query, the shell will not start: <err>`) and the reader carries on. The test-only switch is the private field `TerminalManager.answer_startup_cursor_query` (always true from `new()`; only the test constructor `without_sweep(false)` turns it off; no env var, no command).

### Findings that differ from the brief

- A raw capture with the answer off shows the stalled stream is exactly `ESC[6n`, nothing before it (conhost's `ESC[?9001h`, `ESC[?1004h`, title OSC and the first prompt come after the reply). The "escape sequences before it" part of the rule is therefore a tolerance, not something conhost does today.
- **On this ConPTY (Windows 11 build 26300) a program's later `ESC[6n` never reaches the output stream at all**: with the reader's answer switched off (no filter in the way), a Git Bash `printf` and a PowerShell `[Console]::Write` of `ESC[6n` after the first prompt produce no `ESC[6n` in the stream; conhost answers it itself and types `ESC[2;1R` into the shell's input (visible as `[2;1R` / `1R` at the next prompt). So the "a later query still reaches xterm" check cannot be shown at ConPTY level on this build; the pass-through is covered by pump unit tests (and is the safe choice for a ConPTY that does forward it). I removed the two real-ConPTY tests I had written for it, since they cannot pass here.

### Files

- `src-tauri/portal-core/src/domains/terminal/startup_cursor_query.rs` (new: the filter and `REPLY`)
- `src-tauri/portal-core/src/domains/terminal/manager.rs` (shared writer, `pump_pty_output` / `forward_output` / `emit_shell_events` / `answer_startup_cursor_query` replace the inline reader closure with the same event order, test-only constructor, tests)
- `src-tauri/portal-core/src/domains/terminal/mod.rs` (module)
- Comments only, no logic: `src/lib/domains/terminal/services/terminalOutputBus.ts`, `terminalService.ts`, `composables/useXtermSession.ts` (they said the shell waits for the terminal's answer; they now say the Rust reader answers it and the listener-before-spawn and replay still protect the first prompt and the `133;` markers). The QA-309 frontend fixes are kept. Nothing else in `src/` expected the query in the stream (grep `6n`, `1;1R`, `cursor query`: the remaining hits are test payloads that feed `ESC[6n` to the bus/xterm session mocks, still valid: xterm answers whatever it is given). `runOneshotPty` is unchanged: with the query gone from the stream the stray `^[[1;1R` typed into the coder tab's interactive shell cannot happen.

### Tests

- `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml domains::terminal -- --include-ignored --test-threads=1`: 56 passed, 0 failed (46 s). Without `--include-ignored`: 48 passed, 10 ignored.
- `startup_cursor_query::tests` (12): every one-, two- and three-way split of conhost-shaped streams (bare query, mode sets, OSC titles ended by BEL and ST, `ESC(B`, `ESC=`), text/newline/UTF-8 first closes the window, only the first query is taken, lookalikes (`ESC[?6n`, `ESC[5n`, `ESC[6;1H`, `ESC[6~`, `ESC6n`, ...) pass untouched, `ESC ESC[6n`, held prefix released in order, EOF release, nothing held inside other sequences.
- `manager::startup_query_pump_tests` (9, no ConPTY, scripted reads and a recording stdin): answered once and stripped while a later query passes; split `ESC`,`[`,`6`,`n`; held prefix released by the next read and at EOF; text first means never taken; filter off leaves the query; a failed reply write and a closed session do not stop the reader (the log lines appear); `133;` markers next to the query still parse; a read error ends the reader.
- Real ConPTY (`#[ignore]`, run with `--include-ignored --test-threads=1`): `git_bash_tab_reports_each_command_with_its_exit_status` (QA-308) now runs with nobody answering and asserts the query is not in the output; `*_starts_with_nobody_answering_the_cursor_query` (Git Bash first prompt at 4 threads, 90 handles, 1 child; PowerShell 26 threads, 666 handles: the 1 thread / 25 handle signature is gone); `*_oneshot_runs_with_no_terminal_attached` (the QA-321 scenario: `command: echo qa-321-hello`, no terminal, nobody answering: exits, exit code 0, output has the text, no query in it, both shells); control `a_oneshot_with_no_terminal_hangs_when_nothing_answers` (answer off: still `running` after 4 s, output exactly `ESC[6n`); the two QA-309 late-reply tests now switch the reader's answer off and keep proving the hang and that a late reply starts the shell.
- `cargo clippy --lib --tests` (portal-core): nothing in the new code (two older findings in `terminal/` unchanged: `new_without_default` on `TerminalManager` and `ShellIntegrationParser`, `and_then(Some)` in `shell_integration.rs`). `rustfmt --check` on the touched Rust files: clean. `pnpm check`: 0 errors. `pnpm lint`: prettier, eslint (warnings only, as the repo carries) and the shadcn check pass. `pnpm exec vitest run src/lib/domains/terminal src/lib/domains/coder src/lib/domains/custom_scripts`: 16 files, 171 tests pass. `cargo check` in `src-tauri`: no errors.

### Residual risks

- A conhost that sends no startup query plus an application whose very first output is escape-only and contains `ESC[6n`: that query is taken and answered `1;1` (see the rule above).
- The hold-back: a process whose first output is a lone `ESC`, `ESC[` or `ESC[6` and which then goes silent keeps those bytes until its next output or exit. conhost's query is one write of 4 bytes, so this cannot be conhost.
- Always 1;1: if a future frontend ever attaches an xterm to a process that is already running with content, conhost still believes the cursor is at 1;1 for its first paint. Not a case today (the query exists only at process start).
- A failed reply write is in the app log only, no on-screen message; a shell that is not answered still looks dead (QA-318 asks for the visible stalled state, out of scope here).
- The reader still stops when `EventSink::emit` reports no listener (its contract, unchanged). With the answer written before the first emit, a terminal made over RPC with nobody listening starts, but its output is not read after the first emit nobody received; not tried live.
- QA-309's `## Fix` ("Not covered" and "Design chosen ... Not covered: shells without an xterm") is superseded by this change; I did not edit it.

### How to verify live (tester)

A) Tabs still start with a correct prompt and no stray `^[[...R` text, restored and new, both shells: `QA-307-308-pass2-restored-tab-start-rate.mjs "Terminal 1" N` (PowerShell) and `"Terminal 2" N` (Git Bash), `QA-309-live-restored-rate.mjs`, a New tab of each shell. Pass bar as in QA-309: 0 stalls (1 thread, 25 handles) and no `ESC[1;1R` text at the prompt.
B) `CDP_PORT=9223 node .claude/qa/scripts/QA-321.mjs 25`: both paths (script runner `bash`, coder `executeAgentCommand`) should now finish, the script runner shell at 4 threads, 90 handles. `QA-309-live-noxterm-answer-unblocks.mjs` is no longer needed to unblock anything (it should report the shell finished before the reply).
C) For a coder agent command with the coder tab's xterm mounted, look at the coder tab's prompt: no `^[[1;1R`. A later `ESC[6n` printed by a command will not show up in the stream on this Windows build (see Findings); to see the reader leave it alone you would need a ConPTY that forwards it, so this step is a no-op here, not a failure.
D) The widened race, `QA-309-live-delay-listen.init.js`, with this exe against the UNFIXED frontend (main's vite): restored tabs should show 0 stalls, which proves the Rust answer alone is enough (the first prompt may print late or be missed by the replay-less frontend, which is a different matter: judge the stall by the shell process, not by the screen).

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
