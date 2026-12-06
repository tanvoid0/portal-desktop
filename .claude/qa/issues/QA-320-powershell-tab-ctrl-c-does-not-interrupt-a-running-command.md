---
id: QA-320
title: Ctrl+C does not interrupt a running command in a PowerShell tab (Git Bash tab is fine)
status: fixed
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

<!-- qa-tester: date, mode, what was rerun, result -->
