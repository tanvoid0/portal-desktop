# Handoff — Portal Desktop: sync restore shipped and verified; board reconciled; nothing in flight

_Written 2026-12-02 (second pass). Replaces the earlier 2026-12-02 handoff ("4 unpushed commits; verify restore live, then push"), which was never committed and is gone. The last committed handoff is the 2026-11-25 sync-design one, at ff202db._

## State

- `origin/main` = `main` = `8a669a0` (pushed, 0 ahead / 0 behind). Five commits went up: `a398834` sync restore progress, `83f2558` `pnpm release:install`, `bb09889` agent-platformd open on loopback, `4caf6fe` drive unlock fix, `8a669a0` merge of `fix/drive-sync-lock-release`.
- **Installed release is 0.26.1 from `8a669a06`** (`pnpm release:status`: not behind). The relaunched release's `agent-platformd` holds 18410 with `auth.required:false, mode:open_local`; a status call with no bearer returns 200. The old keyed daemon that made dev builds log "Port 18410 is held by an agent-platform server that rejects this install's key" is gone.
- **Restore verified live** on a throwaway dev instance 2 against a fake sync server: bar steps connecting → downloading → preparing; leaving the Sync page mid-restore and returning keeps the progress card; restart toast; boot notice for applied / applied-with-problem / not-applied; `sync_boot_restore` answers once (a reload does not repeat it). No bugs found. Instance 2 data, credential entries and build dir were cleaned up.
- Only local change: this file (uncommitted, tracked). Everything else is clean.

## Not verified

- Restore against a **real sync server** or a snapshot from **another device**. The test blob was a copy of instance 2's own DB, so project path resolution and the unresolved-projects count came from seeded data. The two failing boots were induced by hand (corrupt `sync_state.json`, blocked `.pre-restore.bak` slot), not by natural faults.
- Board steps #191, #192, #193 were closed from git history (code + review-fix commits on main). No live QA of them was found.
- #502 P3 Mongo / P4 Redis have no live QA on the QA board (P0–P2 do).

## Known rough edges (not bugs, not fixed)

- Each restore adds another persistent "Version N is downloaded" toast, so repeats stack (up to three seen).
- After an applied restore a "Vault locked" dialog appears and returns on the next page load. Expected: the restored vault belongs to another device's key.
- The preparing step took ~3.6 s in a debug build; the bar pulses.

## Files that matter

- `src-tauri/portal-core/src/domains/sync/service.rs` — `pull()` takes `on_progress`; `RestoreProgress {stage: connecting|downloading|preparing, done, total}`; one event per percent; `SyncStatus.restore_pending`.
- `src-tauri/portal-core/src/domains/sync/snapshot.rs` — `BootRestore` + `take_boot_restore()` (answers once), set in `apply_pending_restore`.
- `src-tauri/src/domains/sync/commands.rs` — `sync_pull` emits `sync-restore://progress`; `local_only` RPC `sync_boot_restore`.
- `src/lib/domains/sync/state/restore.svelte.ts` — `restore` state, `runRestore`, `announceBootRestore` (called from `src/routes/+layout.svelte`, desktop branch only).
- `src/lib/domains/sync/components/{RestoreProgressBar,SyncPanel,PasswordDialog}.svelte` — bar, in-page progress card, Cancel→Hide while busy.
- `scripts/release-install.mjs` + `.husky/post-commit|post-merge|post-rewrite` — install script and "behind" notice. Memory: `local-release-install.md`. The installer kills **every** `agent-platformd.exe`, a dev build's included.
- `src-tauri/portal-core/src/domains/ai/platform_daemon.rs` — `daemon_env(data_dir, port, db_url)` sets `AGENT_PLATFORM_MASTER_KEY=""`. `src-tauri/portal-core/src/domains/ai/platform_admin.rs:215` `probe_port` attaches without a token only to an _open_ daemon; a keyed one is reported foreign (`:275`). `load_or_create_key` is still used at `platform_admin.rs:257`.

## Decisions already made

- Restore progress is not forwarded to paired devices — `event_cap` in `src-tauri/src/daemon/mod.rs:462` fails closed and `sync-restore` is not a capability. Do not add one.
- `sync_boot_restore` is `local_only` and one-shot, so a paired device cannot swallow the desktop's notice and a reload does not repeat it.
- Daemon runs open on loopback with an empty (present, not unset) key — the daemon's `.env` loader only fills gaps; host stays pinned to 127.0.0.1.
- No Portal MCP change — `portal.js` has no `sync_*` calls (grepped).

## Board (reconciled 2026-12-02 from git, short notes logged on each)

- Closed: #190, #191, #192, #193 (epic #186), #216 and #325 (epic #197). #325 closed because `91f45d0` already preserves empty dirs.
- #186 stays open: #194 is in-progress — Cursor adapter is on main (`34f3ee7`, `68d0b8c`), **transcript import is not built** and waits on the owner deciding to retire agent-monitor.
- #197 stays open only for **#419**: fix `4206b39` is on main and in the installed build; BLOCKED on the owner's repro (real-sized move, single instance, disk headroom).
- #502 stays in-progress: P0–P4 code is on main; needs live QA of P3/P4.

## Next (all optional; nothing is in flight)

1. Run a restore against a real sync server and a snapshot from a second device.
2. QA #502 P3 Mongo and P4 Redis, and #191–#193 in the live app.
3. The owner's #419 repro, then close #197.
4. Offer to remove the merged worktree `.claude/worktrees/drive-sync-lock` and branch `fix/drive-sync-lock-release` — the user's call.
5. Decide whether to commit this file.

## Gotchas

- Cargo needs `CARGO_TARGET_DIR='D:/build/cargo/portal-desktop'` and `CARGO_BUILD_BUILD_DIR='D:/build/cargo/portal-desktop/build/{workspace-path-hash}'`; `src-tauri/.cargo/config.toml` points at a missing `I:`. The pre-push hook runs `cargo check` (~2 min), so set both before pushing.
- The pre-push hook also runs `pnpm lint` → `prettier --check .`, which covers **this file**. After editing it run `pnpm exec prettier --write .claude/handoff.md`, or the push is rejected (it was, once).
- `portal-core` is **not** a workspace member: run its tests and clippy from `src-tauri/portal-core`; `--workspace` from `src-tauri` skips it. `cargo test` takes one filter before `--`; extra filters go after it.
- A hook blocks a bare `git diff`; use `--stat` or `| head -N`.
- Portal MCP `update` with a long `note` fails with the wrong error ("title less than 200 characters", #50/#577) — keep notes short. Pass `by` or the note is attributed to the task's assignee (an owner-assigned task would show the owner as author).
- This file is tracked in git; overwriting it shows as a modification.
