---
id: QA-320
title: Ctrl+C does not interrupt a running command in a PowerShell tab (Git Bash tab is fine)
status: verified
severity: major
kind: bug
area: terminal (PowerShell hooks / ConPTY input)
mode: tauri
found: 2026-12-06
---

## Use case

Start a long-running command in the Terminal (`ping -n 30 127.0.0.1`, `Start-Sleep 30`, a dev server) and stop it with Ctrl+C.

## Steps

1. Terminal on a dev instance 2, tab "Terminal 1" (PowerShell, the default shell), Terminal view (the "Terminal view (interactive apps)" toggle).
2. Click into the terminal, type `ping -n 30 127.0.0.1`, Enter. Replies start scrolling.
3. Press Ctrl+C. Wait 2.5 s. Type `echo qa309-after-ctrlc`, Enter.

## Expected

The ping stops with `^C`, the prompt comes back and the echo runs (as in any terminal; as in the Git Bash tab, below).

## Actual

Ping keeps printing replies for the full 30 s, the typed `echo` is not echoed and does not run until the ping ends. `Start-Sleep 20` behaves the same (the screen is frozen on the typed line). Nothing but closing the tab stops a runaway command.

- Same result with the byte sent straight to the backend, bypassing the xterm: `send_terminal_input` with `\u0003` to the tab's process, while `Start-Sleep 20` runs: no effect. So it is not a key-handling bug in the page.
- Git Bash tab, same keyboard path (`sleep 20`, Ctrl+C): the prompt comes back, the next command runs.
- Seen on both builds of the QA-309 live run: the fix build (`fix/qa-309-dead-restored-tabs`, 98ff4c5a) and the control build (main f18143a8, no fix), so it is not caused by the QA-309 change.
- Suspect (not verified): how a PowerShell tab is started. `manager.rs` launches it with `-NoLogo -NoProfile -NoExit -Command ". '<temp profile>'"` and the profile overrides `PSConsoleHostReadLine` (about lines 257 to 267). Worth checking whether the shell is left in a state where the console's Ctrl+C is not delivered to the running pipeline, for example by trying the same ping in a PowerShell started without the hook.

## Evidence

`.claude/qa/shots/QA-320-before-powershell-ctrl-c-does-not-interrupt-ping.png` (taken on the control build: the ping replies after Ctrl+C, the typed echo never ran; the build does not matter, the fix build gave the same screen text in the script output).

Script output: `Terminal 1 / ping -n 30 127.0.0.1 -> NOT INTERRUPTED (the command kept running, the next command did not run)`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-320.mjs "Terminal 1" "ping -n 30 127.0.0.1"` (a PowerShell tab on a dev instance 2; `"Terminal 2" "sleep 20"` for the Git Bash comparison, which prints INTERRUPTED when the tab started; a stalled tab, QA-309, shows a blank screen and is not a valid run).

## Fix

**Root cause (proven at test level, with a real ConPTY).** Not the hooks and not the launch arguments. A Portal that was started detached has "ignore Ctrl+C" set, and every child inherits it: PowerShell, `ping`, `Start-Sleep`'s pipeline. The ConPTY turns `\x03` into a CTRL_C_EVENT; a process with the attribute never sees it. Git Bash is fine because MSYS reads the console input itself and does not rely on the event. `scripts/ensure-portal.mjs` (and `release-install.mjs --auto`) start Portal with Node `detached: true`, which libuv maps to `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`, the flag that switches Ctrl+C off. That is inferred for the tester's instance (I did not inspect the live process); what is proven is that the attribute alone produces exactly the reported symptom and clearing it alone cures it.

**Matrix** (real `powershell.exe` in a ConPTY, `ping -n 30 127.0.0.1` and `Start-Sleep 30`, each: Ctrl+C, then `Write-Output` runs; twice in a row; Ctrl+C at an empty prompt). The console input mode read from a second process attached to the shell's console while the command ran was `0x1f7` in every variant (ENABLE_PROCESSED_INPUT set), so the console mode is not the problem.

| variant                                                                                | Ctrl+C ignored (as when launched detached) | Ctrl+C enabled |
| -------------------------------------------------------------------------------------- | ------------------------------------------ | -------------- |
| (a) bare `-NoLogo -NoProfile`, no hook (control)                                       | not interrupted, no prompt in 6 s          | works          |
| (a2) bare `-NoExit -Command 1`, no hook                                                | not interrupted                            | works          |
| the app's launch (`-NoExit -Command ". file"`, hook with prompt wrapper and override)  | not interrupted                            | works          |
| (b) same launch, hook without the `PSConsoleHostReadLine` override                     | not interrupted                            | works          |
| override only (no prompt wrapper)                                                      | not interrupted                            | works          |
| (c) hook via `-NoExit -File`                                                           | not interrupted                            | works          |
| (d) bare shell, hook typed in afterwards (no `-NoExit`, no `-Command`)                 | not interrupted                            | works          |

All 14 runs (7 variants x 2 commands) behaved the same within each column. "Works" means: prompt back well inside 6 s, the next command runs, the second round and the empty-prompt Ctrl+C too.

**Change.** `src-tauri/portal-core/src/domains/terminal/manager.rs`: new `enable_ctrl_c_for_children()` (Windows, `SetConsoleCtrlHandler(NULL, FALSE)` clears this process's inherited attribute) called in `create_process` right before the PTY shell is spawned, so every PTY shell (PowerShell, pwsh, cmd, WSL, Git Bash) starts with the default. The hook script and the launch arguments are unchanged in behaviour; I only moved them out of `create_process` into `POWERSHELL_OSC133_PROFILE` and `powershell_interactive_args()` so tests can use them. The OSC 133 markers, the user's `$PROFILE`, the prompt wrapper, the temp profile cleanup and the 5.1 / pwsh arguments are untouched.

**Tests** (all `#[ignore]`, real shells; `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml domains::terminal -- --include-ignored --test-threads=1`):

- `ctrl_c_interrupts_ping_in_a_powershell_tab`, `ctrl_c_interrupts_start_sleep_in_a_powershell_tab`: an app-started tab (hooks) in a process that ignores Ctrl+C; Ctrl+C, next command, twice, then Ctrl+C at an empty prompt; the interrupted command's block is reported finished (ping exit code -1073741510 = STATUS_CONTROL_C_EXIT, Start-Sleep 1), so its History row is not left pending; the temp profile is gone after the tab closes. Verified to fail without the fix for the right reason (first prompt reached, ping running, "no prompt within 6 s of Ctrl+C").
- `a_bare_powershell_ignores_ctrl_c_only_when_its_parent_does`: the control that proves the cause both ways.

**Checks run.** `cargo test ... domains::terminal -- --include-ignored --test-threads=1` green apart from the unrelated flake below, `cargo clippy --lib --tests` (portal-core) no warning in `manager.rs`, `cargo check` (src-tauri), `pnpm check`, `pnpm lint`.

**Residual risks / notes.** (1) The process-wide flag is cleared for the Portal process for good, so later children (not only PTY shells) are no longer started with Ctrl+C ignored. That is the Windows default and nothing in Portal relies on ignoring it; a dev build run from a terminal now dies on Ctrl+C in that terminal like any program. (2) If a tester's Portal was started some other way and still fails, check how it was launched; the result here does not depend on the runner. (3) Not changed, same family: `ensure-portal.mjs` could drop `detached` or the app could be started without CREATE_NEW_PROCESS_GROUP; not needed now.

**QA-314 (pwsh tab dead): not changed by this fix.** pwsh 7.7 is installed here (Store alias). A managed `pwsh.exe` tab with this fix still loops: 4141 prompts in about 12 s, `echo` typed after the first prompt never ran. That fits the suspected `PSConsoleHostReadLine` override returning at once under PSReadLine 2.4.5 (not verified, nothing changed there). QA-312/315/317/318/319 not touched.

**How to verify live** (a PowerShell tab on the dev instance, started the way the tester starts it, i.e. detached from node): `CDP_PORT=9223 node .claude/qa/scripts/QA-320.mjs "Terminal 1" "ping -n 30 127.0.0.1"` and `"Terminal 1" "Start-Sleep 20"` should print INTERRUPTED; the Git Bash tab (`"Terminal 2" "sleep 20"`) must still print INTERRUPTED; press Ctrl+C at an empty prompt (a new prompt, tab still works); after interrupting a ping, open the History panel: the ping row must be finished (exit code non-zero), not pending; regression of the hook markers: run `echo a`, `false`-style failing commands and a pipeline in a PowerShell tab and check Blocks and History as before. Pending QA-314: a pwsh tab stays dead; not part of this fix.

**Unrelated flake seen while testing:** the QA-321 control `a_oneshot_with_no_terminal_hangs_when_nothing_answers` fails about 1 run in 3 (also with the fix call commented out, 1 of 6): it asserts the output ends with the startup query, but conhost sometimes sends `ESC[?9001h ESC[?1004h` after it. Not touched here.

## Verification

### 2026-12-06: verified live on a throwaway dev instance 2 (mode: tauri)

**Verdict: verified.** Ctrl+C interrupts `ping` and `Start-Sleep` in PowerShell tabs (restored and new), the interrupted command's History row is finished with a non-zero exit code, and the hook still works. One new, separate finding: QA-323 (a failing cmdlet's exit code is a stale `$LASTEXITCODE`).

**How the instance was started** (the way the earlier QA runs started it): `node .claude/qa/scripts/QA-321-live-restart-instance.mjs` = Node `spawn(<exe>, [], { env, detached: true, stdio: 'ignore' })` with `PORTAL_INSTANCE=2`, `PORTAL_DAEMON_PORT=18422`, `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223`, own `WEBVIEW2_USER_DATA_FOLDER`. Exe: debug build of this worktree (branch `fix/qa-320-powershell-ctrl-c`, 438ed61e on 3816b028), `D:\build\cargo\portal-desktop\debug\portal_desktop.exe`, built 17:16 (cargo exit 0, 9m18s). Frontend: vite on 1420 from the worktree. Isolation from the instance's side: log line `Portal Desktop 0.26.1 (dev, pid 55768) logging to ...\com.tanvoid0.portal-desktop.dev.instance-2\instance-2\logs\portal.jsonl`, `[daemon] listening on http://127.0.0.1:18422`. The release (pid 12572, port 18420) was not touched; its process was still running after teardown. Raw output: `.claude/qa/scripts/QA-320-live-run-results-2026-12-06.txt` (part 1, `...-part1-...txt`, only shows a harness problem: a fresh instance has no saved terminal tabs, so `QA-320-live-prep.mjs` creates them; fixed and rerun as `QA-320-live-run-part2.sh`). The whole plan is `QA-320-live-run-all.sh` / `-part2.sh`.

| step | result |
| --- | --- |
| A, `QA-320.mjs` PowerShell tab, `ping -n 30 127.0.0.1` | **3 of 3 INTERRUPTED** (screen: replies stop, `Control-C`, prompt, the next `echo` ran) |
| A, `Start-Sleep 20` | **3 of 3 INTERRUPTED** |
| A, Ctrl+C twice in a row on a running ping, then a normal command | next command ran (`qa320-twice`, History row exit 0) |
| A, Ctrl+C at an empty prompt | a new prompt appeared (4 to 5 prompts on screen), tab kept working (`qa320-empty` ran, exit 0) |
| A, Git Bash `sleep 20` (`Terminal 2`) | **2 of 2 INTERRUPTED** |
| B, History after an interrupt | 4 ping rows (the 3 earlier runs + this one), each **finished with exit code -1073741510 (STATUS_CONTROL_C_EXIT), 2.5 s, output 323 chars**; none pending; `spinners visible (animate-spin)` = **0**; the History panel shows the ping row with the failed icon and 2.5s. Following commands: `echo a` exit 0 (21 ms), `echo b` exit 0 |
| C, hooks | `echo a` ok (exit 0, output `a`), `Get-Process \| Select-Object -First 1` ok (exit 0, 232 ms, table output), `Get-Item C:\nope` shown as failed with its error text, 345 ms (but its exit code is wrong: **QA-323**). Restored PowerShell tab, 5 page loads: **0 of 5 stalled** (31 to 39 threads, 755 to 795 handles). New tab `PowerShell` and `Windows PowerShell`: **both INTERRUPTED** with Ctrl+C |
| D, the cause on this machine | Before any shell existed, the instance exe (started detached from Node) had `ConsoleFlags=1` = ignore Ctrl+C (read from its process parameters with `QA-320-live-flags.ps1`). After the first PowerShell tab: exe **ConsoleFlags=0**, every PowerShell shell **ConsoleFlags=6 (bit 0 clear)**. So the attribute was present at start-up and the fix clears it before the shells are spawned. (The tester's own Node/PowerShell processes also had `ConsoleFlags=1` and passed it to their children, so there was no plainly started control process to compare; no control exe from main was built, as agreed. Git Bash: 2 of 4 `bash.exe` processes show bit 0 set and 2 clear; Git Bash interrupted fine in both runs, MSYS handles Ctrl+C itself) |
| E, regressions | typing echoes and runs (2 marker lines); resize to 1024x600: the command ran (History row), 2 marker lines on screen; after clearing the emulation the xterm drew nothing new while the commands ran (known, not filed); History panel 32 rows with exit code and duration; closing tabs works (the New tab script closed its 2); the instance exe stayed alive through all Ctrl+C runs (ConsoleFlags read at the end, pid 55768); no console errors in any script run; instance log: 1534 lines, 0 panics, 0 error-level |
| F, pwsh tab (QA-314) | not tested: my script asked for a profile "PowerShell 7"; the list offers "PowerShell Core" (also `powershell_ise`, `WSL`, `Ubuntu`, ...). The instance was already torn down when I noticed. The coder reports it unchanged by this fix |

Shots: `QA-320-after-powershell-terminal-view-after-interrupts.png`, `QA-320-after-powershell-blocks-and-history.png`, `QA-320-after-newtab-powershell-ctrlc.png`, `QA-320-after-terminal-regression-resized-1024x600.png`, `QA-320-after-terminal-regression-window-restored.png`. Scripts: `QA-320-live-*.mjs/.ps1/.sh` next to this issue's repro.
