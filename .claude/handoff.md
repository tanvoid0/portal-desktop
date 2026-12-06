# Handoff: QA board pass merged into main, not pushed

_Written 2026-12-06 by the manager session. Replaces the 2026-12-05 handoff; the 2026-12-04 one (integration branch ready for live QA) is in git: `git show d5b9f70:.claude/handoff.md`._

Fresh session: start with "read .claude/handoff.md".

## State

- Repo `D:\projects\portal-desktop`, branch `main`, code tip merged as `c5345139` (the QA-309 dead-restored-tabs fix; later commits are board and handoff only). **Ahead of `origin/main` by about 45 commits (`git log --oneline origin/main..main`), nothing pushed.** Pushing needs the owner.
- The installed release is behind HEAD (`pnpm release:status`). Not installed on purpose: installing restarts the shared daemon on 18420. The owner decides when.
- Every QA branch was merged into `main` and the worktrees (`../portal-desktop-qa-*`) were removed. If a leftover empty directory remains, delete it by hand.
- Uncommitted in the main checkout: only `docs/development/INSTINCT_LIFECYCLE_PLAN.md` (the ECC session's file, leave it). Everything else was committed with this handoff.
- The merged `fix/qa-*` and `qa/integration-wip` branches and the safety stash were deleted after `merge-base --is-ancestor` proved them merged.
- Throwaway instance 2 is torn down: exe, vite, webview, data dir `...dev.instance-2`, its keychain entry. Ports 1420, 9223 and 18422 are free. The release (pid 12572, port 18420) is the only Portal running.

## What this pass did

Manager / coder / qa-tester / end-user split, coders in their own worktrees, one integration tree for the live runs.

Fixed, merged and **verified live** on a throwaway instance:

| Issues                               | Area                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| QA-135, 223, 209, 210, 276, 278, 279 | coder composer, AI review default, new-project form                                                             |
| QA-211, 212, 213, 282                | run output and Stop, running bar, stop confirm names the project                                                |
| QA-249, 268, 269, 270, 281           | per-database edit switch, SQL TLS, Redis auth hint and TTL-safe save                                            |
| QA-280                               | `/ai/coder` crashed (duplicate project paths); one row per folder now                                           |
| QA-277, 285, 283, 286                | Learning settings rewritten; the switch really turns learning off; settings pages obey it                       |
| QA-229, 230                          | Delete project on the project page; confirm says files stay on disk                                             |
| QA-224, 226, 287                     | project picker on task forms (can clear the link); column titles match status labels                            |
| QA-304, 306                          | Terminal history saves (right wire keys, per command, loads on mount); History panel no longer crashes the page |
| QA-307, 308                          | Git Bash tabs get the shell hooks and real exit codes                                                           |
| QA-309                               | Terminal tabs that exist at page load no longer come up dead (see below)                                        |

Fixed and merged, **not fully verified**: QA-239 (drive update warns before removing drive-only refs, notes, remotes). Backend proven on scratch folders. The confirm and cancel dialogs in `DriveSync.svelte` need a disposable USB drive. QA-089 and QA-156 are fixed on main earlier and need a Kubernetes cluster / a live Diagnose run.

Terminal history (QA-304/306) took three rounds: a reviewer found a non-transactional Rust save that could lose history on reload (now one transaction), then live QA found one typed command written as three rows because `startShellIntegrationListener` registered three listeners (guard set after the awaits; now the in-flight promise, plus completions de-duplicated by `process_id:block id`). History is capped to 100 entries per tab, output to 64 KB, failed saves retry (2, 4, 8, 16, 32 s) with one toast a minute, and closing a tab deletes its stored rows. Rust change: `save_command_history` in `src-tauri/src/domains/terminal/commands.rs` only.

Git Bash (QA-307/308) took two review rounds and two live passes. Causes: the hook branch compared `"bash"` against `"bash.exe"`; `--norc` also disabled `--rcfile`; the DEBUG trap fired per pipeline stage; `local st=$?` ran after another statement. Review then found a trap that returned non-zero (kills a `set -e` shell, skips every command under `extdebug`) and that `bash.exe` on PATH is WSL's on this machine. Now: `ShellKind::of_exe` decides shells by executable name, `find_git_bash` picks Git's bash and rejects System32/WindowsApps, bash starts `--noprofile --rcfile <hooks> -i`, `PROMPT_COMMAND` (string or array) is capture, user entries, arm, a user DEBUG trap is chained, only the first command after a prompt is reported, rc temp files are `portal_osc133_dev_*` or `portal_osc133_rel_*`. All in `src-tauri/portal-core/src/domains/terminal/manager.rs`, with real-bash tests that skip when Git Bash is missing. Limits: a tool that changes `PROMPT_COMMAND` after the rc ran is outside the wrapper; on Linux and macOS bash tabs now load `~/.bashrc` plus the hooks for the first time (only tested on Git Bash and WSL bash).

QA-309 (dead restored tabs) took one coder round, one review and one live pass. Cause, proven with a real ConPTY: portable-pty 0.9 creates the ConPTY with `PSEUDOCONSOLE_INHERIT_CURSOR`, so the shell runs nothing until the terminal answers conhost's `ESC[6n`; that query is the first output a tab produces. The frontend spawned first and subscribed afterwards (and on the first terminal of a page load also registered the global `terminal-output` listener only then), and the output bus dropped events with no handler, so xterm never answered and the shell sat at 1 thread, 25 handles, no child. Fix, frontend only (`terminalOutputBus.ts`, `terminalService.ts`, `useXtermSession.ts`): `createProcess` awaits the global listener before spawning; the bus keeps a bounded early-output buffer (128k chars per process, 16 processes, 30 s TTL, nothing held for a released process) and replays it in order to the first handler; `isConnected` is set before subscribing. Live on a throwaway instance with the same exe: control (main frontend) stalled 11 of 15 PowerShell loads and 16 of 16 loads with the listener held back 1.5 s; the fix stalled 0 of 68 plain and 0 of 16 widened loads. **Covers tabs with an xterm only**: shells started without one (coder agent terminal command, script runner) still never start on Windows (QA-321). Known residuals: destroy-during-await leak (QA-311), a dev-only HMR listener race, osc8 tail hold. Two `#[ignore]` real-ConPTY tests in `manager.rs`: `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml waits_for_the_cursor_reply -- --ignored --nocapture`.

Review-driven changes worth knowing: learning's Off gate used to cache `true` and never re-read the flag, so Off never worked. It now reads the saved flag on every collection and **fails closed** when the read fails (badge shows Unknown, switch disabled, Try again). The Rust `learn_pattern` family still does not check the flag (QA-303).

Behaviour changes to confirm with the owner: the board's "Done" column now reads "Completed" (one label source, `taskStatusLabel`). Old repro scripts that look up columns by "Backlog" or "Done" (`QA-080`, `QA-tasks-drag`, `QA-tasks-v2*`) need "To Do" and "Completed". `UpdateTaskRequest` gained an optional `clear_resource` flag (additive, defaults false, MCP unaffected; `portal.js` `update` still cannot clear a project link).

## Board

231 verified, 80 open, 3 fixed (QA-089, 156, 239), 4 needs-decision, 4 wontfix, 1 not-reproduced (counted with `grep -l "^status: <s>" .claude/qa/issues/*.md`; the earlier 208/78 in this file was stale).

**Owner decisions waiting:**

- QA-284: learned patterns go into the Online sync snapshot (only the activity history is stripped). Keep with honest copy (current), strip them, or add a switch.
- QA-290 depends on that: nothing learned can be deleted (no per-row forget, no "forget everything", Clean Up disabled).
- QA-191 (vault dialog position), QA-205 ("Sync all" label on the drive tab), QA-300 (dev server URL not clickable in Run details).
- QA-089 and QA-156: need a cluster / a live Diagnose to close.

**Open majors, in suggested order:**

1. QA-321 (new, major): any shell started without an xterm never starts on Windows, because nothing answers ConPTY's cursor query: the coder agent's terminal command (`runOneshotPty`) never resolves, and the script runner path hangs too (`ScriptRunner` is exported but no route mounts it). Proven live: sending `ESC[1;1R` by hand starts the stalled shell. Same on main. Design call for the owner: answer `ESC[6n` with `ESC[1;1R` in the Rust reader thread and strip it from the stream (covers every consumer, loses the real cursor position that `INHERIT_CURSOR` exists for), or answer it per consumer. Also: the coder oneshot writes the replayed query into the coder tab's interactive xterm (stray `^[[1;1R` input there; not reproduced).
2. QA-320 (new, major): Ctrl+C does not interrupt a running command in a PowerShell tab (`ping -n 30`, `Start-Sleep`); Git Bash is fine; also fails when `\x03` is sent straight to the backend; same on main. Suspect, not verified: the `-Command ". '<profile>'"` launch plus the `PSConsoleHostReadLine` override in `manager.rs`.
3. QA-317: the WSL, Ubuntu and Command Prompt profiles silently open Windows PowerShell (`resolveSessionSettings.ts` swaps any shell without hooks for the workspace default). Same on main. It also means the earlier Command Prompt and WSL passes in QA-304 and QA-308 really exercised PowerShell.
4. QA-289: setting a task to Cancelled makes it vanish into Archive with no toast and no undo; the Cancelled filter shows nothing.
5. QA-312 (bash subshell `( ... )` and function definitions get no start marker, so the next rows shift; fix direction: start the marker from `PS0`, which would also fix QA-315 pipeline labels), QA-314 (the PowerShell Core tab is dead in every tab; suspected `PSConsoleHostReadLine` override), QA-290 (see above), QA-199 (workflow `foreach` ignored), QA-200 (dark-theme error text 1.87:1), QA-129 (pnpm preflight breaks runs), QA-198, QA-240.

Terminal follow-ups from the QA-304/306/307/308 live runs: QA-313 (typing `exit` leaves a messy row and a spinning block), QA-315 (Git Bash block titled by its first command for `a | b`), QA-316 (with `shopt -s extdebug` a phantom `__git_ps1` block follows every command), QA-318 (typing into a dead tab is accepted; history row stays pending, console-only error), QA-319 (the input bar sends CRLF on Windows; bash shows an empty prompt after each command), QA-310 (History panel average prints an unrounded float and pushes Clear off the edge), QA-311 (every page reload leaves the old PowerShell and conhost running), QA-305. Rows of tabs removed through `cleanupStaleData`, `closeTabsForResource`, `clearAll` or `clearStorage` stay in the DB (only the close button and Ctrl+W delete them).

Other open from this pass: QA-283 follow-ups QA-302 (Languages filter splits across two entries) and QA-303 (Rust commands do not check `ml_enabled`); QA-288 (nav drawer opens by itself under 768px; vendored sidebar, compose on top, do not edit `ui/`); QA-291 to QA-301 (end-user UX: orientation, AI > Code and Database first-run, task counts disagree, "Toggle Status" copy, Blocked-By ids, project field with 213 items, timezone, stopped runs read "cancelled"); QA-305 (learning records only the last shell command, usually `exit`).

## Process notes (what bit us)

- **Do not junction `node_modules` into a worktree.** `$lib` then resolves into the other tree, and `pnpm check` reports 50+ phantom errors. Run `pnpm install --frozen-lockfile --prefer-offline --store-dir D:/build/pnpm-store` instead (the repo's `.npmrc` points at `I:/`). Remove a junction with `cmd /c rmdir`, never recursively.
- `pnpm lint` took about 20 minutes with two other `eslint src` runs going. Run heavy checks one at a time; the machine sits at 85 to 99 percent RAM.
- `portal-core` is not a workspace member: `cargo test --lib --manifest-path src-tauri/portal-core/Cargo.toml <filter>`.
- `git worktree remove --force` can leave a directory behind on Windows when `node_modules` has a locked file. Finish with `Remove-Item -Recurse -Force`.
- A background `&` inside a Bash tool call is killed when the call returns; use the tool's `run_in_background`.
- **A QA tester deleted 9 unrelated old tasks from instance 2's copied DB** by filtering on the "QA " title prefix. Instance 2 is a copy, so the release was not affected. Brief testers to delete fixtures by exact id.
- Tester shots must keep unique names. Two tracked shots were overwritten and restored from git; the new versions are saved as `sweep-tasks-create-bottom-2.png` and `sweep-tasks-multiselect-2.png`. Two end-user shots named "dark" show light theme; the real ones end in `-2`.
- `devUrl` is fixed at 1420; nothing reads `PORTAL_DEV_PORT`. Memory note `dev-restart-testing.md` is corrected (including: do not read the release daemon to prove isolation).
- A bare `git diff` is blocked by a hook; use `--stat` or `| head -N`.
- QA worktrees can be sparse (`core.sparseCheckout` is on and `.claude/qa/shots/` is excluded), so `git add` of a shot needs `--sparse -f`. Check `git sparse-checkout list` in a new worktree.
- A page init script cannot replace `window.__TAURI_INTERNALS__.invoke` (non-writable, non-configurable). To widen a Tauri-event race live, hold back the `plugin:event|listen` request at `fetch` instead: `.claude/qa/scripts/QA-309-live-delay-listen.init.js`. A control run on an unfixed frontend needs only a second vite from the main checkout against the same debug exe (the Rust side is the same), one tree at a time on port 1420.

## One thing the owner should review

The 2026-12-04 live QA tester said it read the project count from the release daemon on 18420, against the standing rule never to touch 18420 or the release database. The release DB's size and mtime moved during that run; the running release writes to it, so it is probably its own writes, but that cannot be proved from here. No session in this pass touched 18420 or the release (the later testers were told not to, and their reports say they did not).

## Files that matter

- `.claude/qa/README.md`: board contract. `.claude/qa/issues/`, `.claude/qa/scripts/`, `.claude/qa/shots/`.
- Canonical repro scripts updated this pass: `QA-249.mjs` (per-database), `QA-249-redis-per-db.mjs`, `QA-268-sql-ssl-require.mjs`, `QA-270-redis-save-drops-expiry-added-elsewhere.mjs`, `QA-135-sticky-multitask.mjs`, `QA-286-*.mjs`, `QA-287-*.mjs`.
- `docs/development/INSTINCT_LIFECYCLE_PLAN.md`: untracked, not ours.
- Running a live QA: memory note `dev-restart-testing.md`; exe `D:/build/cargo/portal-desktop/debug/portal_desktop.exe` (build with `CARGO_TARGET_DIR='D:/build/cargo/portal-desktop'` and `CARGO_BUILD_BUILD_DIR='D:/build/cargo/portal-desktop/build/{workspace-path-hash}'`).
