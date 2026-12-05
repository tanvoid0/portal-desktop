---
id: QA-308
title: "Git Bash tab (Windows) never gets the shell-integration hooks: every block spins forever and every History row stays pending (no output, exit code or duration)"
status: verified
severity: major
kind: bug
area: terminal (shell integration, Rust manager.rs)
mode: tauri
found: 2026-12-05
---

## Use case

Open a Terminal tab with the "Git Bash" profile, run commands, and read the result in the command blocks and in the History panel (the QA-304 fix saves each command's output, exit code and duration from the shell's end-of-command report).

## Steps

1. Terminal, pick "Git Bash" in the profile dropdown, click New tab (a `bash.exe` tab).
2. Open History. Run `echo qa-308-a`, then `ls | grep x`.

## Expected

Each command's block finishes (check mark, exit code, duration) and its History row shows exit status, duration and output, once.

## Actual

Both blocks keep the spinner (`Command Blocks 3 total`, all spinning; the output text is the raw terminal stream including the `tanvo@... MINGW64 ~ $` prompts). Both History rows stay at the hourglass; the stored rows have `exit_code` null, `duration` 0 and empty output, and they never complete. No duplicate rows here (the entry is saved at submit and nothing ever completes it). Nothing is shown to the user.

Cause (code reading, matches what was seen): `src-tauri/portal-core/src/domains/terminal/manager.rs` resolves the Windows Git Bash profile to `("bash.exe", ...)` (~line 93-94), but the branch that writes the OSC 133 rcfile and passes `--rcfile` is guarded by `shell_cmd == "bash"` (~line 310), which is false for `"bash.exe"`. So on Windows the bash hooks are never injected and no `CommandStarted`/`CommandCompleted` event ever arrives. (QA-307, the hook's exit code, can only matter once this works.) The same tab on PowerShell and on Command Prompt completes normally.

## Evidence

`.claude/qa/shots/QA-308-before-gitbash-blocks-spin-forever-history-pending.png` (blocks spinning, History rows hourglass). Instance 2 stored rows for the tab (`ls | grep x`, `echo qa10-a`): `ec=null dur=0 out=""`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-308-gitbash-blocks-spin-forever.mjs` (opens a Git Bash tab, runs the two commands, prints the pending rows, closes the tab again).

## Fix

Root cause (three layers, all in `manager.rs`):
1. The injection branch was `!cfg!(windows)` and compared `shell_cmd == "bash"`, but Windows resolves the Git Bash profile to `"bash.exe"`: the rcfile was never written on Windows.
2. The args were `--noprofile --norc --rcfile <f>`, and bash's `--norc` switches `--rcfile` off as well (tested: with `--norc` the rcfile is not read). So the hooks never loaded on any OS, Linux and macOS bash included; the old guard only hid it on Windows.
3. The DEBUG trap fires for every simple command, so `ls | grep x` sent two `A`/`C` and one `B`: the parser opened a block for `ls` that nothing completed (spinner, extra pending History row). That would have kept the repro's second command broken once 1 and 2 were fixed.

Fix:
- One classifier, `ShellKind::of_exe` (file stem, case-insensitive, any directory, `.exe` optional), used for every "which shell" decision: injection (PowerShell/pwsh, zsh, bash), `oneshot_shell_args` and the resolved executable. `ShellKind::requested` is the tolerant form for what the caller asked for: exact executable first, then the old name-in-the-string match for profile names and command lines (`Git Bash`, `"C:\...\bash.exe" -li`), so nothing that resolved before resolves differently, except that a directory called `cmd...` no longer turns `C:\cmdr\bash.exe` into cmd.exe. Unknown shells (sh, dash, tcsh, ...) are `Other`: launched as before, no hooks.
- Bash injection now runs on Windows. Args: `--noprofile --rcfile <f> -i` (no `--norc`). The rcfile path is passed as the Windows temp path unchanged: tested that Git Bash accepts `C:\Users\...` natively. On Windows the rcfile first sources `/etc/bash.bashrc`, which `--rcfile` would skip and which holds Git Bash's `user@host MINGW64 cwd` prompt.
- The hook runs once per prompt (`__portal_osc133_ready`, armed by precmd, cleared by the first DEBUG firing), so pipelines and `a && b` give one start and one end. Also covers QA-307 (`$?` read first).

Files: `src-tauri/portal-core/src/domains/terminal/manager.rs` only (`src-tauri/src/domains/terminal/commands.rs` has no shell comparison that matters for this).

Checks: `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml terminal`: 13 passed, 1 ignored; with `--include-ignored` 14 passed. The ignored test `git_bash_tab_reports_each_command_with_its_exit_status` starts a `bash.exe` tab through `TerminalManager::create_process` in a real ConPTY and gets `echo` 0, `false` 1, `ls | grep zzz...` 1, one start per command (answers ConPTY's cursor query itself, as xterm does in the app). Negative control: with the bash branch disabled it times out waiting for the first `133;B` while the MINGW64 prompt appears, i.e. the QA-308 state. `cargo check` and `cargo build` in src-tauri: ok, no new warnings in terminal/ (the 2 in `commands.rs` are old); `cargo clippy` on portal-core: nothing new in terminal/. rustfmt clean.

Not verified: the app itself (no dev build was started). The debug exe `D:/build/cargo/portal-desktop/debug/portal_desktop.exe` was rebuilt from the worktree (mtime 2026-12-05 00:53:10 -04:00); rerun `CDP_PORT=9223 node .claude/qa/scripts/QA-308-gitbash-blocks-spin-forever.mjs` against it. Known cosmetic limit: the block label for a pipeline is its first command (`ls`), because the hook reports `$BASH_COMMAND`; History keeps the typed text. Frontend `TabBar.svelte` still has a comment "bash on Windows (Git Bash) has no hooks" and defaults Git Bash below pwsh/powershell/zsh; both are now stale but harmless.

Also fixes QA-307. Worktree `D:/projects/portal-desktop-qa-bash`, branch `fix/qa-307-308-bash-shell-hooks`.

Round 2 (review of 47b83108; edits uncommitted on top of it), all in `manager.rs` plus one comment in `TabBar.svelte`:
- The DEBUG trap and every helper it calls now always return 0 (they killed a `set -e` shell and, under `shopt -s extdebug`, skipped every command); under extdebug the trap also fires inside our functions, so it ignores them by FUNCNAME.
- On Windows the Git Bash profile no longer goes through `bash.exe` on PATH (on a machine with WSL that is Linux bash in System32, which cannot open the Windows rcfile path and got no hooks). It launches Git's own bash (`%ProgramFiles%`, `%ProgramFiles(x86)%`, `%LocalAppData%\Programs\Git`, then a PATH hit not under System32/SysWOW64/Sysnative/WindowsApps); hooks only for that. With only WSL's `bash.exe` the tab starts exactly as before (no args, no hooks).
- The rcfile now wraps what the user's rc left: PROMPT_COMMAND (string or array) becomes status-capture, the user's entries, arm; a user DEBUG trap is chained (runs first, its status is the trap's status). Not covered: a PROMPT_COMMAND or DEBUG trap changed at runtime after the rc (a tool that appends to PROMPT_COMMAND).
- `requested` no longer matches shell names inside directory names (`C:\tools\cmdr\sh.exe` stays unknown); temp rc names carry the build flavour (`portal_osc133_dev_`/`_rel_`) and the sweep only takes its own flavour plus unflavoured names older than a day; the ignored ConPTY test uses Git's explicit path and always closes the tab; the unit tests build bash's argv with the same `bash_interactive_args` as `create_process`.
- New real-bash tests for errexit+nounset, extdebug, string/array PROMPT_COMMAND, user DEBUG trap (plain and with extdebug status); pure tests for the Git Bash pick rule. Against the old script the same scenarios reproduce the reviewer's findings (shell dies, commands skipped, mislabelled blocks, user prompt command and trap lost).
- Checks: `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml terminal` 26 passed, 1 ignored; the ignored ConPTY test passes with `--include-ignored` (Git's `bin\bash.exe`, 2.9 s, no leaked bash or rcfile); `cargo check` ok, clippy and rustfmt clean for terminal/.

## Verification

2026-12-05, mode tauri (instance 2, same build as QA-307: commit 47b83108 debug exe).

- Original repro `CDP_PORT=9223 node .claude/qa/scripts/QA-308-gitbash-blocks-spin-forever.mjs`: `ok`. `echo qa-308-a` and `ls | grep x` both completed (check marks, `1ms` / `131ms`, output `qa-308-a` / `g_privs.txt`), 0 of 2 pending, 0 spinners, stored rows all have exit codes. Shot `.claude/qa/shots/QA-308-after-gitbash-history-completed-2.png`.
- By hand in a Git Bash tab (`QA-307-308-verify-gitbash-exit-codes-and-rows.mjs`): `echo`, `ls | grep x`, `true && false`, `sleep 3`, then reload: exactly one row per typed command, each with exit code, duration and output; UI rows == `load_command_history` rows; no duplicates, none pending. A pipeline and an `&&` list give ONE start and ONE end.
- Restored tab: `QA-308-verify-gitbash-after-reload.mjs "Terminal 3" 6`: a Git Bash tab that already exists when the page loads (new shell) completed its commands in 6 of 6 reloads. After a full app restart (instance 2 killed and relaunched) per-tab UI rows == rpc rows on all 4 tabs and a new Git Bash command completed (`QA-308-verify-counts-after-app-restart.mjs`, PASS).
- Ergonomics (`QA-307-308-verify-gitbash-ergonomics.mjs`, Terminal view): the usual green `tanvo@Zenbook MINGW64 ~` prompt with the purple/yellow parts, colours (printf red/green/blue, `ls --color=always` blue/green/cyan), alias defined in the session works, the real `~/.bashrc` is still sourced (`SDKMAN_DIR` set; nothing in it was edited), `cd /c/Users` updates the prompt, Tab completion (`cd /c/Users/tan` -> `/c/Users/tanvo/`; `/c/Prog` completes only the common prefix, as bash does), Ctrl+C at a prompt and on a running `sleep 30` (exit 130, back at a prompt), three empty Enters create no block and no row, `exit` ends the shell with `Process exited with code: 0` and History keeps all commands, no console errors. First prompt created no block or row (0 stored). Shots: `QA-308-after-gitbash-terminal-view-prompt.png`, `-colours-cd.png`, `-ctrlc-sleep.png`, `-after-exit.png`, `QA-308-after-gitbash-tab-completion.png`.
- Neighbours: PowerShell, a second PowerShell tab and Command Prompt tabs still complete (one row per command, in order, counts == rpc after reload), close-tab deletes only its own rows (`QA-304-verify-one-row-per-command-all-shells.mjs`, `QA-304-verify-close-tab-only-own-rows.mjs`). Profile list unchanged: Command Prompt, PowerShell, powershell_ise, PowerShell Core, Git Bash, WSL, Windows PowerShell, Azure Cloud Shell, Ubuntu, Developer Command Prompt / PowerShell for VS 18; WSL and Windows PowerShell tabs open and complete commands.

Result: verified. Gaps found next to it, filed or extended separately and none of them is the QA-308 root cause: QA-312 (subshell / function definition get no start marker; Evidence added), QA-313 (`exit` row output and spinning block, every shell), QA-314 (PowerShell Core tab dead, hook script and args identical on main), QA-315 (pipeline / `&&` block titled by its first command).


## Verification (2026-12-05, second pass)

Mode tauri, instance 2, same build and setup as the QA-307 second pass (head 4c615fea; app started from a scrubbed env, PATH with `C:\Windows\System32` first so `bash.exe` on PATH is WSL's; `where bash.exe` there gives `C:\Windows\System32\bash.exe` first).

- Git's bash, not WSL's: the Git Bash tab's process is `C:\Program Files\Git\bin\bash.exe --noprofile --rcfile C:\Users\tanvo\AppData\Local\Temp\portal_osc133_dev_bashrc_<guid> -i` (child `...\usr\bin\bash.exe`). In the tab: `echo $MSYSTEM` = `MINGW64`, `$OSTYPE` = `msys`, `uname -o` = `Msys`, `BASH=/usr/bin/bash 5.2.26`, prompt `tanvo@Zenbook MINGW64 ~` with the usual colours, `trap -p DEBUG` = our `__portal_osc133_preexec`. Shot `QA-308-pass2-after-profile-gitbash-which-bash.png`.
- First-pass checks on a new tab (`QA-307-308-verify-gitbash-exit-codes-and-rows.mjs new`, `QA-307-308-verify-gitbash-ergonomics.mjs`): `echo`, `ls | grep x` (output `g_privs.txt`), `true && false`, `sleep 3` (3087 ms), `false` 1 each one row with exit code/duration/output; coloured prompt; alias works; `~/.bashrc` still sourced (`SDKMAN_DIR=/c/Users/tanvo/.sdkman`); `cd` updates the prompt; Tab completion (`cd /c/Prog` completes the common prefix `Program`, as bash does because `ProgramData` and `Program Files` both exist; the script's regex wants `Program Files`, so its one FAIL line is the script, as in the first pass); Ctrl+C at a prompt and on `sleep 30` (130); three empty Enters create no row (9 -> 9); `exit` ends the shell and History keeps all rows. No console errors. Shots `QA-308-after-gitbash-terminal-view-prompt-2.png`, `-colours-cd-2.png`, `-ctrlc-sleep-2.png`, `-after-exit-2.png`.
- WSL and Ubuntu profiles: they do not open WSL at all. A frontend rule swaps every shell without hooks for Windows PowerShell (same on main), so there is no WSL bash, `ll` alias or Linux PS1 to compare; filed as QA-317 (also covers "Command Prompt"). Not testable here: "only WSL's bash.exe is installed" (this machine has Git).
- Counts after an app restart (`QA-308-verify-counts-after-app-restart.mjs`): UI rows == rpc rows on every tab, none duplicated. Its last step (a new command in the Git Bash tab restored at startup) FAILED: see below.
- Round-2 scenarios B1/B2/B3: see QA-307 second pass (start under `set -eu`, extdebug commands run and are reported, array PROMPT_COMMAND labelled right, user hooks and DEBUG trap kept). Defect found next to B2: QA-316.

Not fully clean: a Git Bash tab that already exists when the page loads (or when the app starts) often comes up as a dead shell. Page-load runs (`QA-308-verify-gitbash-after-reload.mjs`, `QA-307-308-pass2-restored-tab-start-rate.mjs`): 2 of 6, 1 of 5 and 5 of 10 loads (about 8 of 21) left the tab blank (no prompt, input ignored) with its two typed commands pending; after a restart of instance 2 the restored tab was dead too. In the first pass this was 0 of 6. The stalled shell is a `Git\bin\bash.exe` launcher with 1 thread, 25 handles and no `usr\bin\bash.exe` child, i.e. the process never got past start-up. PowerShell tabs show the same signature (2 of 10 loads, QA-309), and new tabs never stalled (8 of 8 in `QA-307-308-pass2-newtab-start-rate.mjs`, and every other Git Bash New tab opened in this pass, about 10 more, came up with a prompt), so this is the QA-309 start-up stall, not the hook code; but the Git Bash rate looks higher than in the first pass and I cannot tell from here whether launching Git's `bin\bash.exe` launcher (instead of PATH's `usr\bin\bash.exe`) makes it worse. Evidence and numbers added to QA-309 (severity raised); shot `QA-307-pass2-before-gitbash-restored-tab-hooks-missing-diagnostics.png`.

Result: verified (hooks, exit codes, explicit Git Bash resolution, one row per command). The restored-tab stall is tracked in QA-309.
