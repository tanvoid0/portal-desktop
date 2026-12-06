---
id: QA-309
title: "PowerShell tab sometimes starts without shell integration: blocks spin forever and History rows stay pending (1 in ~8 page loads at first, 5 of 8 once many leftover shells existed)"
status: verified
severity: major
kind: bug
area: terminal (shell integration startup)
mode: tauri
found: 2026-12-05
---

## Use case

Open the Terminal (or reload it) and run commands in the PowerShell tab.

## Steps

1. Terminal on a dev instance 2 (PowerShell), History panel open.
2. Reload the page (header "Refresh page"), wait 3.5 s, run `echo a` and `echo b`. Repeat 8-10 times.

## Expected

Every load: blocks finish with a check mark, History rows show exit code, duration and output.

## Actual

In some loads the commands never complete: both blocks keep spinning (they are the manual "no hooks" blocks, so `hasIntegration` was never set for that shell), and both History rows stay at the hourglass; stored rows `exit_code` null, `duration` 0, `output` empty (that is the documented limit for a shell without hooks, but PowerShell has hooks). Not caused by the QA-304 fix (the spinning blocks do not depend on it), but it defeats it. Seen: 1 of 8 loads early in the session, then 5 of 8 in the repro script run after ~65 leftover PowerShell processes had piled up (QA-311). The cause is not known; it may be slow start of the new shell under that load (the hook script not yet sourced), or a lost `listen`: `startShellIntegrationListener` swallows its own errors (`catch {}` in `commandBlockStore.ts`).

## Evidence

`.claude/qa/shots/QA-309-before-powershell-blocks-spin-forever-history-pending.png` (copy of the first catch: two spinning blocks, hourglass rows, `Avg: 74.8ms` from earlier rows). Script output: `load 3: BUG commands never completed (rows 2, exit codes null,null)`.

Observation 2026-12-05 on the QA-307/308 fix build (commit 47b83108): the PowerShell tab that exists at page load started without integration in the first load of the regression run (Terminal 1: 4 History rows pending, 0 stored after reload), and in 2 of 8 loads of the repro script (loads 4 and 6; shots `QA-309-after-powershell-no-integration-script-6.png`, `-7.png`), after about 130 leftover shell processes from earlier reloads (QA-311) had piled up. Same range as the original report, so the Git Bash change neither fixes nor worsens it. Tabs opened with New tab after load were never affected (PowerShell, Windows PowerShell, Command Prompt, WSL, Git Bash: all completed), and a restored Git Bash tab completed in 6 of 6 reloads.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-309-powershell-intermittently-no-integration.mjs 8` (run it after fixing QA-311, or restart the instance first, to separate the two).

## Fix

Fixed in code on branch `fix/qa-309-dead-restored-tabs`. Not run in the live app (the coder cannot); the cause is confirmed at the OS and unit level, the live rate is for the tester.

**Scope: this fix covers terminal tabs, the shells that have an xterm.** Only an xterm answers ConPTY's cursor query. Other users of `createProcess` have no terminal to answer it, so on Windows their shells stay blocked exactly as in this issue, whatever the bus does; see "Not covered" below. Those are a separate open problem, not fixed here.

**Root cause (one line).** The shell does not start until the terminal answers ConPTY's cursor query (`ESC[6n`), and the app could lose that query between the spawn and the first subscription: the `terminal-output` listener was registered after `create_terminal_process` returned and the handler after that, so the first terminal of a page load (a restored tab, or the first start of the app) emitted its query into nothing. Tabs made later find the listener in place, which is why they never stalled.

### What is proven and what is inferred

Proven, by tests in this branch:

- `portable-pty` 0.9 creates the ConPTY with `PSEUDOCONSOLE_INHERIT_CURSOR`. Real ConPTY (Git Bash through the explicit `Git\bin\bash.exe`, and `powershell.exe`, three runs each): the only output a started tab produces is `ESC[6n`, 24 to 286 ms after `create_process` returns.
- With that query unanswered for 3 s the shell process has exactly the signature in the second-pass notes: **1 thread, 25 handles, 0 children** (Git Bash: the launcher with no `usr\bin\bash.exe` under it; PowerShell: `powershell.exe` before any of its own code), and no `133;` marker was output. In every run (five runs, both shells).
- Answering 3 s late still starts the shell (Git Bash 4 threads, 90 handles, 1 child; PowerShell about 30 threads, about 690 handles; first prompt 0.9 to 2.7 s after the reply), also with a `resize_terminal` in between (what `fit()` does right after subscribing). So "reply late" is harmless; a dead tab needs a reply that never comes. ("Never" is inferred: 3 s of silence plus the dead tabs in the QA runs that stayed dead.)
- On main, output emitted before a handler subscribes is dropped (`emit()` in `terminalOutputBus.ts` returned when the process had no handler yet). Run against the main sources, 17 of the 39 tests in the three touched test files fail: the replay tests, `useXtermSession` (the cursor reply is not forwarded while the subscribe is pending) and `createProcess` (listener registered after the spawn). All pass on the fix.

Inferred, needs the live run:

- That the listener setup of the first terminal of a page load (dynamic `import('@tauri-apps/api/event')` plus the `listen` IPC, which only started after the create call returned) is slower than the 24 to 286 ms the query needs, and that Tauri does not queue an event for a listener that is not registered. It fits every observation: only tabs present at load or start, both shells, Git Bash 8 of 21 and PowerShell 2 of 10, a fresh instance with few leftover shells already stalling, tabs from New tab never stalling (the listener exists, and the create response reaches the page before the event, with only microtasks before the subscription).
- A second drop point in the same chain, fixed too: xterm's answer goes out through `onData`, which forwards only while `isConnected`, and that was set after the subscribe await.

### Design chosen: buffer in the bus, listener before spawn (option A)

1. `TerminalService.createProcess` awaits `ensureTerminalOutputListener()` before it invokes `create_terminal_process` (it used to start it after, fire-and-forget). If the listener cannot be registered the create fails with that error (logged, thrown) instead of starting a shell that will stall.
2. `terminalOutputBus` holds output for a process nobody subscribed to yet and replays it, in order, to the first handler registered, before the subscribe call returns, then forgets it. Limits: 128k characters per process (the start of the stream is kept, later chunks dropped, the `exit` marker always kept, one `console.warn` per process), 16 processes (oldest first), 30 s TTL counted from the first chunk and freed by a timer even when no further event arrives. A process that was subscribed and released is remembered (256 ids) and never held again. Second and later subscribers get live output only (no double replay).
3. `XtermSession.startInteractive` sets `isConnected` and maps the process to its tab before subscribing, so a reply produced while the held output is replayed is forwarded.
4. `ensureListener` no longer caches a failed registration for the life of the page.

Why A and not a client-generated process id (B): every shell start goes through `createProcess` and every output subscription through `subscribeTerminalOutput`, so one fix at that choke point stops output being lost for all callers, present and future; B needs every caller to subscribe before creating, widens the Rust and `/rpc` contract and still needs the listener-before-spawn change. Nothing is timing-based. The residual window of A is only the TTL and the caps, which are far beyond the milliseconds between the spawn and the subscription. Losing no output is not the same as answering the query, though: see "Not covered".

No MCP impact: `create_terminal_process` and `terminal-output` are not used in `portal.js` (grep), and no command, parameter or event changed.

### Files

- `src/lib/domains/terminal/services/terminalOutputBus.ts` (hold and replay, release memory, retry after a failed registration)
- `src/lib/domains/terminal/services/terminalService.ts` (listener before spawn; the post-spawn `setupOutputListener` is gone)
- `src/lib/domains/terminal/composables/useXtermSession.ts` (connected and tab-mapped before subscribing)
- tests: `services/terminalOutputBus.test.ts` (new, 22), `composables/useXtermSession.test.ts` (new, 5), `services/terminalService.test.ts` (+2), and in `src-tauri/portal-core/src/domains/terminal/manager.rs` two real-ConPTY tests (`git_bash_waits_for_the_cursor_reply_and_starts_when_it_comes_late`, `powershell_waits_for_the_cursor_reply_and_starts_when_it_comes_late`; `#[ignore]` like the existing Git Bash tab test because they spawn shells: `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml waits_for_the_cursor_reply -- --ignored --nocapture`).

### Checked

- `pnpm check`: 0 errors. `pnpm lint`: prettier clean, eslint 0 errors (the repo carries about 3200 warnings; none from the new files, the three in `terminalService.ts` were there before), shadcn check passed.
- `pnpm exec vitest run src/lib/domains/terminal src/lib/domains/learning src/lib/domains/coder src/lib/domains/custom_scripts`: 17 files, 179 tests pass (the 3 touched test files: 40 tests).
- `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml domains::terminal -- --include-ignored --test-threads=1`: 29 passed, 0 failed (includes the existing Git Bash tab test and both new ones). After the review follow-up the two new tests were rerun one at a time and pass; they now judge the unanswered shell against the same shell once started (fewer threads, under half the handles, no child) instead of a fixed thread count, and always kill the shell. `cargo clippy --lib --tests` on portal-core: no findings in `terminal/manager.rs`.
- Other restored-tab causes looked for and not found: no double mount for one tab in the restore path (`TerminalWorkspace` mounts a tab's session once, on first activation, and its `{#key}` only changes with the tab's shell or directory); a hidden xterm is not an issue (the session sits in a `visibility: hidden` box with its real size, and xterm answers the query in its parser either way); the `resize` after subscribing is harmless (tested above). The shell-integration listener (`shell-integration-event-v2`) can lose events the same way, but only from the first prompt on, which is seconds after the spawn: a lost first prompt only delays `hasIntegration` until the first command's own `133;A/C`, which supersedes the manual block, so it is not part of this cause and was left alone.

### Not covered: shells without an xterm (found in review, not fixed here)

On Windows a `createProcess` shell stays blocked until something answers its cursor query. In the app only an `XtermSession` does (xterm's parser replies through `onData`). These consumers have no xterm bound to the process, so nothing answers and the shell stays at 1 thread, 25 handles, as in this issue:

- `src/lib/domains/custom_scripts/state/scriptRunner.svelte.ts` (`handleRun`, about lines 182 to 210): creates a `bash` process, subscribes to the output, then sends the script text.
- `src/lib/domains/custom_scripts/components/ScriptRunner/RunningInstancesView.svelte` (line 58): a second subscriber to the script runner's process, with no terminal either.
- `runOneshotPty` in `src/lib/domains/coder/services/coderTerminalCoordinator.ts` (about lines 169 to 198): the coder agent's terminal command. The oneshot process has no xterm of its own; its output is written into the coder tab's interactive xterm with `ref.write`. So the query that replay now delivers deterministically (before, whenever the subscribe won the race) is parsed by that xterm and its reply `ESC[1;1R` goes to the coder tab's interactive shell as stray typed input (`^[[1;1R`), not to the oneshot process, which stays blocked.
- Terminals created over RPC on the daemon (no webview, no xterm).

None of this is a regression of the change: before it the query was either lost (same hang), or delivered and left unanswered (script runner), or answered by the wrong xterm (coder oneshot, whenever its subscribe won the race). The fix does not make them worse; it also does not fix them.

What would: answer `ESC[6n` with `ESC[1;1R` in the Rust reader thread and strip it from the stream the first time it appears, so a shell never depends on a webview. That covers all of the above (and tabs too), at the cost of the real cursor position `INHERIT_CURSOR` exists for (a tab's xterm would start at 1;1). That is a design call; it is to be filed as its own issue.

### Known residuals (reviewed, deliberately left)

- The destroy-during-await leak in `useXtermSession.ts` (a session destroyed while its create is in flight keeps its process): QA-311.
- A generation-token race in the bus across Vite HMR: dev only.
- The osc8 tail hold in `handleOutput` can keep back the end of a chunk: it does not trigger for the cursor query today (a complete CSI), so tabs are not affected.
- The released-id memory in the bus is more machinery than strictly needed; kept as is.

### Residual risk

- If the live restored-tab runs still stall after this, there is a second cause; the first thing to look at is whether xterm saw the query at all (the held-output replay or the live event) versus whether `send_terminal_input` for `\x1b[1;1R` reached the shell. `Get-Process` on the stalled shell shows the same 1 thread, 25 handles when it is this.
- Proposed, not built: (a) in Rust, if the reader has seen `ESC[6n` and nothing has been written to the PTY within about 5 s, log it and emit a `terminal-stalled` event the tab can show as "shell did not start" with a restart button (this is also the visible state QA-318 asks for); (b) answering the query in Rust and stripping it from the stream would remove the dependency on the webview entirely, but it loses the real cursor position that `INHERIT_CURSOR` exists for, so it is a design call.

### How to verify live

1. Dev instance 2 as for the earlier passes: `CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-restored-tab-start-rate.mjs "Terminal 2" 30` (Git Bash) and `"Terminal 1" 30` (PowerShell), then `QA-309-powershell-intermittently-no-integration.mjs 8`. Suggested pass bar: **0 stalls in 30 restored-tab loads per shell** (before: about 38% and 20%, so 30 clean loads is not luck), plus one app restart with the Terminal page open at start, and New tab still fine.
2. Make the race wider on purpose, with nothing left in the product: before the app's scripts run (Playwright `page.addInitScript`, or CDP `Page.addScriptToEvaluateOnNewDocument`) and then reload, delay only the registration of the output listener:

```js
const invoke = window.__TAURI_INTERNALS__.invoke;
window.__TAURI_INTERNALS__.invoke = (cmd, args, opts) =>
  cmd === 'plugin:event|listen' && args?.event === 'terminal-output'
    ? new Promise((r) => setTimeout(r, 1500)).then(() => invoke(cmd, args, opts))
    : invoke(cmd, args, opts);
```

Tauri's `listen` calls `window.__TAURI_INTERNALS__.invoke('plugin:event|listen', { event, target, handler })` late-bound (checked in `@tauri-apps/api` 2), so this holds the listener back by 1.5 s. Expectation: a build without this fix stalls the restored tab on nearly every load (the query is out 24 to 286 ms after the spawn); with it the create waits for the listener and the tab starts 1.5 s later, 0 stalls. I could not run this; try it on the fixed build first, and on main (or the earlier installed release) as the control.
3. While a tab is stalled (if one ever is): `Get-Process -Id <shell pid>` showing 1 thread and 25 handles means the query was not answered; any other state is a different problem.
4. The consumers that are not covered, on this build: run a script from the Utilities script runner, and run a terminal command through a coder agent (an agent thread whose tool calls the terminal). For each, report whether the command starts and prints, or hangs (then check the shell with `Get-Process`: 1 thread and 25 handles is this problem). For the coder command also look at the coder tab's own terminal for a stray `^[[1;1R` typed into its prompt. The expectation is that they hang on Windows; the result decides how urgent the Rust-side answer is. If the script runner fails earlier on its fixed `/home/tan` working directory, that is a separate matter; note it.

## Verification

<!-- qa-tester -->

### 2026-12-06: verified live on a throwaway dev instance 2 (mode: tauri)

**Verdict: fixed for terminal tabs. Verified.** The cause in the Fix section is confirmed live, the fix removes the stall in every run, and the control (frontend of main f18143a8, same exe, same instance data, only vite swapped) stalls both naturally and on demand. The consumers without an xterm are not fixed and were never meant to be: new issue QA-321.

Setup: debug exe built from the worktree (`CARGO_TARGET_DIR=D:/build/cargo/portal-desktop`), started with `PORTAL_INSTANCE=2`, daemon 18422, CDP 9223, its own WebView2 folder; data in `...\com.tanvoid0.portal-desktop.dev.instance-2\instance-2` (its own log line: `Portal Desktop 0.26.1 (dev, pid ...)`, database path under that dir). Frontend from vite on 1420, one tree at a time (served file checked each time: the worktree's `terminalOutputBus.ts` has `holdEarly`/`EARLY_OUTPUT_LIMITS`, main's does not; `createProcess` awaits `ensureTerminalOutputListener()` before `create_terminal_process` only in the worktree). Release (pid 12572, port 18420) not touched. Raw output of every run: `.claude/qa/scripts/QA-309-live-run-results-2026-12-06.txt`.

A stalled tab in every case was the same thing: the History rows stay pending, the shell has **1 thread, 25 handles, no child** (healthy: PowerShell 26 to 29 threads and about 740 handles, Git Bash 3 to 4 threads, 90 handles, 1 child). That is the signature this issue and the Fix section describe, so the query was not answered.

| run (restored tab, page reload) | control (no fix) | fix |
| --- | --- | --- |
| PowerShell, plain, 15 / 30 loads | **11 of 15 stalled** (loads 3 to 10, 13 to 15) | **0 of 30** |
| Git Bash, plain, 15 / 30 loads | 0 of 15 (plus 1 of 8 and 3 of 8 in two more undelayed runs, see the note: 4 of 31 in all) | **0 of 30** |
| PowerShell, listener registration held back 1500 ms, 8 loads | **8 of 8 stalled** | **0 of 8** |
| Git Bash, listener registration held back 1500 ms, 8 loads | **8 of 8 stalled** | **0 of 8** |
| `QA-309-powershell-intermittently-no-integration.mjs 8` | not run | **0 of 8** |
| New tab, 2 each: PowerShell, Git Bash, Windows PowerShell, Command Prompt | not run | 8 of 8 completed their first command |
| app restart, first terminal of the page (PowerShell tab, then Git Bash tab) | not run | both completed, 2 restarts |

The widened race is verified to be applied (not assumed): `window.__qa309.events` per load. Control: `create:called` at t=811 ms, `create:returned` +60 ms, `listen:requested` right after, `listen:registered` 1500 ms later: the shell's query is out before Rust has a listener, 16 of 16 loads dead. Fix: `listen:requested` at 860, `listen:registered` at 2366, `create:called` at 2367 (1 ms later), the tab starts 1.5 s later and runs, 16 of 16 loads fine. So the cause is confirmed (the query is lost when the listener is not there before the spawn) and listener-before-spawn is what makes the fix work. The replay buffer of early output was not what rescued these runs, since the listener is registered first; it did deliver the held `ESC[6n` to a late subscriber in the QA-321 script runner path (the output `\u001b[6n` reached the subscriber).

Notes on the numbers and the method:

- The issue's suggested wrapper cannot be installed: on the live app `window.__TAURI_INTERNALS__` and its `invoke` are non-writable and non-configurable (checked with `getOwnPropertyDescriptor`). The listen request is held back at the `fetch` that carries it (`http://ipc.localhost/plugin:event|listen`, body names `terminal-output`) instead: `QA-309-live-delay-listen.init.js`. Same effect, nothing left in the product. Two earlier control runs had no delay applied (wrapper did not take; then the init script threw), which is why those are counted as plain control runs: Git Bash 1 of 8 and 3 of 8 stalled by themselves (shots `QA-309-before-control-delayed1500-stalled-terminal2-load7.png`, `QA-309-before-control-delayed1500-fetch-stalled-terminal2-load2/3/4.png` are natural stalls of the unfixed frontend, not widened ones, despite the name).
- The control stall rate varies with machine load (Git Bash 0 of 15 in the clean run, PowerShell 11 of 15 in loads 3 to 10 in a row), as in the earlier passes; the on-demand widening is what makes the control deterministic. The fix never stalled in 68 plain (30 + 30 restored-tab loads, 8 repro loads) and 16 widened loads.
- Between runs, the instance's leftover shells (QA-311) were killed every 5 loads, only ones below the instance-2 exe, so memory stayed bounded; the same policy ran in control and fix.
- First restart check was with PowerShell as the active tab (`after-fix-restart-first-start-powershell.png`, name lacks the QA prefix); `QA-309-after-fix-restart-gitbash-active-tab.png` is also a PowerShell restart (the active tab had not been flushed to disk when the app was stopped, so Terminal 1 came up); the Git Bash restart is `QA-309-after-fix-restart-second-start.png`.

Regression checks on the fix build: typing in the xterm and the History panel work (rows with exit code and duration, 100 visible); closing a tab works (New tab script closes each); window resized to 1024x600 with a started tab: the next command ran and showed (2 lines on screen, shot `QA-309-after-fix-terminal-regression-resized-1024x600-4.png`); no console errors in any run (`console errors: none` after every script). Two things found around this, both also on the control build and so not caused by this fix: Ctrl+C does not interrupt a running command in a PowerShell tab (QA-320), and after clearing a 1024x600 emulation the xterm stopped drawing new output although the commands ran (History complete); that second one I could not separate from my own `Emulation.clearDeviceMetricsOverride` and did not file it. Shots `-resized-1024x600-5.png`, `-resized-1024x600-6.png`, `-window-restored-3.png` and `-window-restored-4.png` were taken on the control build (the script name says after-fix, the frontend was main).

Not covered by the fix, checked on both builds: script-runner path and coder oneshot command hang at 1 thread / 25 handles and finish within a second once the reply is sent by hand: QA-321. The stray `^[[1;1R` in a coder tab was not testable (needs a mounted coder xterm during a oneshot).

Scripts: `QA-309-live-restored-rate.mjs`, `QA-309-live-delay-listen.init.js`, `QA-309-live-procs.mjs`, `QA-309-live-restart-check.mjs`, `QA-309-live-set-active-tab.mjs`, `QA-309-live-terminal-regression.mjs`, `QA-309-live-noxterm-consumers.mjs`, `QA-309-live-noxterm-answer-unblocks.mjs`, `QA-309-live-ctrlc.mjs`. Shots: `QA-309-before-control-plain-stalled-terminal1-load{3..10,13..15}.png` (the problem, plain), `QA-309-before-control-delayed1500-gitbash-stalled-terminal2-load{1..8}.png` and `QA-309-before-control-delayed1500-powershell-stalled-terminal1-load{1..8}.png` (widened), `QA-309-after-fix-restart-second-start.png` (Git Bash alive after an app restart on the fix build).

## Observation 2026-12-05, second pass (QA-307/308 round-2 build, head 4c615fea): the stalled shell never starts at all, and Git Bash tabs hit it more often

Severity raised from minor to major: the failure is not "no hooks", it is a dead tab.

- What a stalled tab looks like: the Terminal view is completely blank (no prompt, typed text is not echoed), the input bar accepts commands but they stay pending; shot `.claude/qa/shots/QA-307-pass2-before-gitbash-restored-tab-hooks-missing-diagnostics.png` (blank terminal, spinning block `echo qa-diag-...`, hourglass row).
- Process signature (instance 2): the shell process the app spawned exists but has 1 thread, 25 handles and no CPU time, where a healthy one has 83+ handles (bash) or 600+ handles and 9-15 threads (PowerShell). For Git Bash it is the `C:\Program Files\Git\bin\bash.exe` launcher with no `usr\bin\bash.exe` child. Two stalled `powershell.exe` processes from the loads 9 and 10 of a 10-load PowerShell run have the same 1 thread / 25 handles. So the shell is blocked before its own code runs (before it could source the hook script), which fits a ConPTY start-up wait (conhost `--headless --inheritcursor` is waiting for the terminal's cursor-position reply and the restored tab's terminal is not there to answer) rather than a hook problem. That is a guess from the symptom; not verified.
- Only tabs that exist when the page loads (or the app starts) are hit. Tabs made with New tab never stalled (8 of 8 Git Bash in `QA-307-308-pass2-newtab-start-rate.mjs`, about 10 more in this pass, plus the PowerShell/Windows PowerShell/Developer PowerShell ones).
- Rates in this pass: restored Git Bash tab, 8 of 21 page loads (`QA-308-verify-gitbash-after-reload.mjs`: 2/6, 5/10; `QA-307-308-pass2-restored-tab-diagnose.mjs`: first stall on load 5) and again at the first app start of a restart; restored PowerShell tab 2 of 10 (`QA-307-308-pass2-restored-tab-start-rate.mjs "Terminal 1" 10`: loads 9 and 10). The first pass had 0 of 6 Git Bash and about 2 of 8 PowerShell. A fresh instance with few leftover shells already stalled 5 of 10 Git Bash loads, so QA-311 (leftover shells) is not the whole story. Whether the explicit `Git\bin\bash.exe` launcher raises the Git Bash rate (the first build started PATH's `usr\bin\bash.exe` directly) is not separable from here.

Repro: `CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-restored-tab-start-rate.mjs "Terminal 2" 10` (Git Bash tab) or `"Terminal 1"` (PowerShell tab): prints `NOT COMPLETED rows=2 exit=null,null` for each stalled load.
