---
id: QA-323
title: A failing PowerShell cmdlet reports the exit code of an earlier native command (for example -1073741510 after an interrupted ping)
status: verified
severity: minor
kind: bug
area: terminal (PowerShell hooks, exit code)
mode: tauri
found: 2026-12-06
---

## Use case

Run a few commands in a PowerShell tab; read the exit code on the block and in the History row of one that fails.

## Steps

1. Dev instance 2, PowerShell tab ("Terminal 1"), with the QA-320 fix (Ctrl+C works now).
2. Terminal view: `ping -n 30 127.0.0.1`, Enter, Ctrl+C after 2.5 s (the ping row gets exit -1073741510, which is right: STATUS_CONTROL_C_EXIT).
3. Block view: run `Get-Item C:\nope` (a cmdlet, no native program involved).

## Expected

The block and the History row show a small exit code for the failed cmdlet (1), the same as for any failed cmdlet in a fresh tab.

## Actual

The block header and the error card both say `exit -1073741510` and the History row stores `exit_code -1073741510` (the ping's code), 345 ms later. Every later failing cmdlet in that tab shows the same stale number until another native command runs. The failed icon and the error text are right; only the number is wrong. Seen in the QA-320 live run (`QA-320-live-run-results-2026-12-06.txt`, line for `Get-Item C:\nope`).

Where: `src-tauri/portal-core/src/domains/terminal/manager.rs` line 778, in the PowerShell hook: `$code = if ($?) { 0 } elseif ($global:LASTEXITCODE) { $global:LASTEXITCODE } else { 1 }`. `$LASTEXITCODE` belongs to the last native program and survives later cmdlets, so a failed cmdlet takes it whenever an earlier native command left a non-zero value. Not new with the QA-320 fix (that only made Ctrl+C reach the ping so it ends with a non-zero code); reading the code, any earlier failing native command (`cmd /c exit 5`) should give the same, not run separately.

## Evidence

`.claude/qa/shots/QA-323-before-failing-cmdlet-shows-stale-exit-code.png` (block "Get-Item C:\nope" with the red `exit -1073741510` badge, twice).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-320-live-powershell.mjs "Terminal 1" QA-323-repro` (prints `"Get-Item C:\nope" -> [{"exit":-1073741510,...}]`; needs a PowerShell tab on a dev instance 2).

## Fix

Fixed in b440d383 (the autopilot session): the Windows PowerShell prompt hook reads `$Error[0]` to tell a failed cmdlet from a native failure, so a cmdlet error no longer reports an earlier native command's exit code. It was checked in a standalone script, not live.

## Verification

Reopened.

- Date: 2026-12-18
- Mode: dev:web (UI http://localhost:1420, daemon 18421) in headless Edge via Playwright, not the Tauri window. Windows PowerShell tab (`powershell.exe`, PSEdition Desktop 5.1), Block view and Terminal view.

**Short version.** The two cases in the issue are fixed. The fix breaks a control the brief asked about: a native command that fails while its stderr is redirected with `2>&1` now reports exit 1 instead of its own code (git: 128 before the fix, 1 now). Reopening so the hook can tell a native stderr record from a failed cmdlet.

**Proof the fix is loaded.** First command in a fresh tab: `(Get-Command prompt).ScriptBlock.ToString().Contains('__portal_last_err')` returned `True`. `$PSVersionTable.PSEdition` returned `Desktop`.

**Original cases, rerun (block exit badge = History row exit_code, read through `load_command_history`):**
- (a) `cmd /c exit 5` -> block `exit 5`, History 5. Then `Get-Item C:\nope` -> block `exit 1`, History 1 (was 5 before the fix). Pass.
- (b) Terminal view: `ping -n 30 127.0.0.1`, Ctrl+C after 3 s -> ping row -1073741510 (correct, STATUS_CONTROL_C_EXIT). Back to Block view, `Get-Item C:\nope` -> block `exit 1`, History 1 (was -1073741510). Pass.

**Controls:**
- `cmd /c exit 5` alone, first command in the tab -> 5. Pass.
- `cmd /c exit 5`, then `Get-Date` -> `Get-Date` 0 (no badge). Pass.
- `Get-Item C:\nope`, then `cmd /c exit 7` -> 7 (block and History). Pass.
- `cmd /c "dir C:\nope 2>&1"` (redirect inside cmd) -> 1, which is dir's real errorlevel. Pass, but this form does not exercise the problem below.
- `cmd /c "echo oops 1>&2 & exit 5"` (no PowerShell redirect) -> 5. Pass.
- FAIL: `cmd /c "echo oops 1>&2 & exit 5" 2>&1` (redirect done by PowerShell) -> block `exit 1`, History 1. The same command without `2>&1` is 5.
- FAIL: `git -C C:\nope status` -> 128 (correct). `git -C C:\nope status 2>&1` -> 1. Same command, same failure, different number.
- Edge: `$Error.Clear(); cmd /c exit 9` on one line -> 1 (a separate `cmd /c exit 9` -> 9). Rare, same cause family (the saved last-error reference no longer matches).

**Reopen: numbered repro steps**
1. Terminal, PowerShell tab (Windows PowerShell), Block view.
2. Run `git -C C:\nope status`. Block header and History row show exit 128.
3. Run `git -C C:\nope status 2>&1`. Expected 128 (git failed, the same failure as step 2). Actual: block header, error card and History row all show exit 1.
4. Same with `cmd /c "echo oops 1>&2 & exit 5" 2>&1`: expected 5, actual 1.

Cause, checked in a plain `powershell.exe` outside the app (5.1.26100): when `2>&1` is applied to a native command, each stderr line becomes an `ErrorRecord` in `$Error` (`FullyQualifiedErrorId` = `NativeCommandErrorMessage`, `$LASTEXITCODE` still 5 or 128). The new `$newErr` check in `prompt` in manager.rs (~line 792) sees a new `$Error[0]`, so it returns 1 and never reaches `$LASTEXITCODE`. A failed cmdlet gives `PathNotFound,Microsoft.PowerShell.Commands.GetItemCommand`, so a check that ignores records whose `FullyQualifiedErrorId` starts with `NativeCommandError` would keep (a) and (b) and restore the native code. Suggestion only; the coder decides. The pre-fix value 128 follows from the old formula (`$LASTEXITCODE` truthy -> used); I did not run the old hook.

**Residual, pre-existing (not caused by the fix, same area):** `cmd /c "echo warn 1>&2" 2>&1` (exit code 0, one stderr line) shows `exit 1` and a red failed block. Windows PowerShell 5.1 sets `$?` to false when redirected stderr produced records; the old formula also fell through to 1 here (derived, not observed on the old hook). A successful command is shown as failed. Worth a separate minor issue.

**Evidence (same folder):**
- QA-323-after-blocks-exit-codes.png
- QA-323-after-ctrlc-then-cmdlet-blocks.png (ping -1073741510 then Get-Item exit 1)
- QA-323-after-history-panel.png
- QA-323-after-native-stderr-redirect-shows-exit-1-not-128.png (git 128, git 2>&1 exit 1, `$Error.Clear()` line exit 1, cmd exit 9)

**Cleanup:** every tab I opened (26 over the whole run, including the ones for the other three issues) was removed over rpc by tab id: process killed, saved session deleted, History rows cleared (`clear_command_history` with that tab id only). Afterwards no running terminal process on the daemon and 0 History rows for my tab ids. Nothing else touched.


### Batch 8 re-check (2026-12-18)

Verified.

Date: 2026-12-18
Mode: dev:web (UI localhost:1420, dev daemon 18421), headless Edge via Playwright. Windows PowerShell 5.1 tab (a fresh "Terminal 2"), Block view; History read through `load_command_history` (called from inside the page).

Steps
1. Opened /terminal, chose Windows PowerShell in the shell picker, New tab.
2. Block view: `(Get-Command prompt).ScriptBlock.ToString().Contains('NativeCommandError')` returned `True` (new hook loaded).
3. Ran cases 1-6 in order, then the known residual.
4. Terminal view: `ping -n 30 127.0.0.1`, Ctrl+C after 3 s. Back to Block view, `Get-Item C:\nope`.
5. Read the block header badge and the History rows (RPC and the panel).
6. Removed my tabs' process, session and history rows by tab id.

What I saw

| # | Case | Expected | Block header | History row |
|---|------|----------|--------------|-------------|
| 1 | `git -C C:\nope status` | 128 | 128 | 128 |
| 2 | `git -C C:\nope status 2>&1` | 128 | 128 | 128 |
| 3 | `cmd /c "echo oops 1>&2 & exit 5" 2>&1` | 5 | 5 | 5 |
| 4a | `cmd /c exit 5` | 5 | 5 | 5 |
| 4b | then `Get-Item C:\nope` | 1 | 1 | 1 |
| 5a | `Get-Item C:\nope` | 1 | 1 | 1 |
| 5b | then `cmd /c exit 7` | 7 | 7 | 7 |
| 6 | `$Error.Clear(); cmd /c exit 9` | 9 | 9 | 9 |
| 7 | ping Ctrl+C'd (Terminal view) | -1073741510 | -1073741510 | -1073741510 |
| 7 | then `Get-Item C:\nope` (Block view) | 1 | 1 | 1 |
| residual | `cmd /c "echo warn 1>&2" 2>&1` (real exit 0) | out of scope | exit 1, red failed block | 1 |

All 7 pass. The residual is unchanged (successful command shown as failed); it needs its own issue if not already filed.

Shots (this folder): QA-323-blocks-1.png, QA-323-terminal-view-ctrlc.png, QA-323-blocks-2.png

## Fix (second pass)

The prompt hook now ignores a new `$Error[0]` whose `FullyQualifiedErrorId` starts with `NativeCommandError` (what `2>&1` makes of a native program's stderr) and treats a cleared `$Error` as no new error, so `git ... 2>&1` keeps 128 and `cmd /c "echo oops 1>&2 & exit 5" 2>&1` keeps 5. `windows_powershell_tab_runs_each_typed_command_and_reports_it` now covers the redirect case and passes (ignored test, run with `--ignored`). Not run in the app; needs a tester. The `exit 0` plus `2>&1` stderr case (shows failed) is not fixed here.
