# Handoff — Portal Desktop: sync restore shipped; Database Explorer P3/P4 majors fixed and verified, QA-267 fixed, merged and pushed to `origin/main` (26a795a)

_Updated 2026-12-03 on top of the 2026-12-02 second-pass handoff (c16a491). New this pass: independent live QA of #502 P3 Mongo and P4 Redis (25 issues), the four majors fixed, reviewed and re-verified live, then merged into `main` with `--no-ff`; QA-267 (Redis URL + `ssl:true`) was fixed afterwards the same way. Pushed 2026-12-03: `origin/main` = `main` = `26a795a` (this docs correction sits on top of it)._

## State

- Before this pass `origin/main` = `main` = `c16a491` (pushed; it holds the sync-restore commits `a398834`, `83f2558`, `bb09889`, `4caf6fe`, `8a669a0`). This pass added six commits on top (`3937b4c`, `7aa37c8`, merge `1dfba3d`, `3e89fa8`, `da0acd7`, merge `26a795a`), **pushed to `origin/main` on 2026-12-03** as a fast-forward.
- **The checkout is shared by other live sessions.** While this work ran, another session ("Learning data application") ran `git checkout -b feat/learning-loop-wired` and committed `f34c586` in this same directory; "ECC integration for portal desktop and MCP" was also working here. That branch is **not mine and not merged**; it is based on `c16a491` and touches the learning domain only (no overlap with DB-explorer files). The DB-explorer work was therefore committed and merged from a **separate git worktree** so the shared checkout's `HEAD` was never switched. Check `git branch --show-current` before committing anything here.
- **Installed release is 0.26.1 from `8a669a06`** (it was not behind when this pass started; `main` has since moved past it, see "Not installed" below). The relaunched release's `agent-platformd` holds 18410 with `auth.required:false, mode:open_local`; a status call with no bearer returns 200. The old keyed daemon that made dev builds log "Port 18410 is held by an agent-platform server that rejects this install's key" is gone.
- **Restore verified live** on a throwaway dev instance 2 against a fake sync server: bar steps connecting → downloading → preparing; leaving the Sync page mid-restore and returning keeps the progress card; restart toast; boot notice for applied / applied-with-problem / not-applied; `sync_boot_restore` answers once (a reload does not repeat it). No bugs found. Instance 2 data, credential entries and build dir were cleaned up.
- **DB Explorer QA and fixes (2026-12-03):** a qa-tester drove throwaway dev instance 2 against the owner's local `mongod` (writes only to scratch db `portal_qa_scratch`, since dropped) and throwaway Docker Redis 7 containers (since removed). Two QA rounds filed `QA-241`..`QA-262`, `QA-264`..`QA-270` (`QA-263` is skipped on purpose: a legacy GitHub-issue script `QA-263.mjs` exists; `QA-267.mjs` is likewise legacy, so the new QA-267 repro carries a slug suffix). A coder fixed the four majors, an independent reviewer found follow-ups (also fixed), and a second live QA run verified all four. Instance-2 data, credential entries and processes were cleaned up and checked. Docker Desktop was started for this and left running; the `redis:7-alpine` image (58.5 MB) is still pulled.
- Gates on the final tree (run by the lead, not just the coder): `portal-core` `database_explorer` tests 77 pass, full `portal-core` lib 735 pass, clippy 0 warnings in `database_explorer` (the repo has ~240 pre-existing ones elsewhere), `cargo check`, `pnpm check` 0 errors, `pnpm lint` 0 errors. The git hooks did not run for the worktree commits (`.husky/_` is generated per checkout), and the pre-push hook skipped its local gate on the push (it grades only the checked-out `HEAD`, and the shared checkout was on another branch): **CI is the first full gate these commits get.** The QA-267 change (Rust only) was gated separately in its worktree: `database_explorer` 85 pass, clippy clean there, `cargo check` ok, plus a live test against a plaintext Redis.
- **Not installed:** the installed release (0.26.1 from `8a669a06`) does not contain these fixes. `pnpm release:install` would ship them but restarts the shared daemon on 18420, so it was not run.

## Not verified

- Restore against a **real sync server** or a snapshot from **another device**. The test blob was a copy of instance 2's own DB, so project path resolution and the unresolved-projects count came from seeded data. The two failing boots were induced by hand (corrupt `sync_state.json`, blocked `.pre-restore.bak` slot), not by natural faults.
- Board steps #191, #192, #193 were closed from git history (code + review-fix commits on main). No live QA of them was found.
- #502 P3/P4 live QA did **not** cover: a real TLS server (the TLS success paths are untested; only "fails against a plaintext server" is proven), an authenticated Mongo (authSource / vault `database` mapping), Docker discovery of Mongo, SDK-service discovery of Redis, Redis < 6 (the KEEPTTL error wording), a Redis with `databases` > 16 (by code db16+ is unreachable), the vault-locked path for a Redis source, a real mid-rehash scan order change on a >200-entry hash, the Mongo "connection died during the write" wording (unit-tested only), DEL on a huge collection, screen-reader and keyboard-only write flows, and real (not CDP-emulated) window resizing.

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
- #502 stays in-progress: P0–P4 code is on main; the four majors are fixed and verified; the open issues below remain. Notes logged 2026-12-03.

## Database Explorer QA (board: `.claude/qa/issues/`)

**Verified fixed (live, 2026-12-03):** QA-244 Mongo `ssl:true` now connects with TLS or fails with a clear message (`ssl:true` over a URI saying `tls=false` is treated as TLS: fail closed, the coder's call). QA-241 Mongo/Redis editors are height-bounded (192–640 px) and scroll inside themselves. QA-255 Redis Save/Delete are compare-and-set (`WATCH` → re-read → compare version token → `MULTI … EXEC`, no `EVAL`); stale/vanished keys refuse with Reload / "Create as new key", an untouched TTL box sends `KEEPTTL` (or a plain `SET` if the key had none), values > 1 MiB, binary and non-string are not editable (Delete still works). QA-256 the Redis tree classifies INFO/CONFIG failures: auth → visible hint (wording depends on credential origin), permission denied → counts unknown ("—") and db0..db15 reachable, a missing database → "Database N is not available on this server", network errors shown and logged.

**Open (QA-267 is listed first because it was just fixed and awaits verification):**

- **QA-267 (major) is FIXED, not yet QA-verified:** a `redis://` URL-secret credential with `ssl:true` used to connect in plaintext (`RedisDriver::connect` read `tls` only in the host/port branch). Now `url_info`/`with_tls` switch the parsed address to verified TLS through redis-rs's `set_addr`; the flag never sets `insecure` (only a `rediss://…#insecure` URL does), and a `redis://…#insecure` URL upgrades to verified TLS. Unit and scripted-server tests pass (`database_explorer` 85), and the ignored live test failed as required against a real plaintext Redis (the lead ran it, 2026-12-03). Left for the qa-tester: the `.mjs` repro against a built dev instance. Not covered: a successful TLS connect through the URL branch (no TLS Redis available). Seen, not fixed: `valkey://` / `valkeys://` URL secrets are treated as passwords.
- **QA-249 (needs the owner):** one per-source "Enable editing" switch makes `admin`/`config`/`local` (Mongo) and all 16 DBs (Redis) writable. The backend gate itself is correct.
- **QA-268 (needs-decision, code-read only):** Postgres and MySQL ignore the credential's `ssl:true` flag (sqlx defaults); not tested live.
- **QA-269 (minor):** opening a Redis key after auth became required shows a raw `Pipeline failures: … "NOAUTH"` (`load()`'s pipe is not classified).
- **QA-270 (minor):** a key with no expiry that gets one set elsewhere has it silently dropped by a Save with the TTL box untouched (the version token does not cover TTL).
- **App-wide, surfaced here:** QA-243 error toasts never auto-dismiss and cover modals; QA-252 failed source has no Retry and "Vault is locked" has no Unlock action; QA-247 the Query tab with a Mongo/Redis source silently runs SQL against Portal's own SQLite.
- The rest (~17) are minor/polish: raw driver errors QA-242/257, no collapse/filter QA-246, a11y QA-248, stale counts and no refresh QA-264, and so on.
- Known consequences of the fixes, not bugs: edits/deletes now need `WATCH`/`MULTI`/`EXEC`, so a Redis ACL user without `@transaction` (or a proxy without `MULTI`) that could edit before gets a visible error; Delete of an unchanged >200-entry hash/set can show a false "changed" while the server is mid-rehash (fails safe, Reload fixes it); `db_redis_write` now needs a `version` token for edit/delete.

## Next (all optional; nothing is in flight)

1. Have the qa-tester verify QA-267 (dev instance + `.claude/qa/scripts/QA-267-redis-url-secret-ignores-ssl-flag.mjs`). **The dev build must come from a checkout of `main`**: the shared checkout may be on another session's branch (`git branch --show-current`), which would not contain the fix. Use a worktree of `main` (it needs `pnpm install` for vite) or wait for that session to finish. Then fix QA-269/270; QA-249 and QA-268 need the owner first.
2. Check CI on `origin/main` (26a795a and the docs commit above it) — nothing has run those commits remotely yet. The other session's `feat/learning-loop-wired` is its own to merge; it is based on `c16a491`, so it will need `main` merged in.
3. Run a restore against a real sync server and a snapshot from a second device.
4. Live QA of #191–#193 (still unchecked).
5. The owner's #419 repro, then close #197.
6. Offer to remove the merged worktree `.claude/worktrees/drive-sync-lock` and branch `fix/drive-sync-lock-release` — the user's call.

## Gotchas

- Cargo needs `CARGO_TARGET_DIR='D:/build/cargo/portal-desktop'` and `CARGO_BUILD_BUILD_DIR='D:/build/cargo/portal-desktop/build/{workspace-path-hash}'`; `src-tauri/.cargo/config.toml` points at a missing `I:`. The pre-push hook runs `cargo check` (~2 min), so set both before pushing.
- The pre-push hook also runs `pnpm lint` → `prettier --check .`, which covers **this file**. After editing it run `pnpm exec prettier --write .claude/handoff.md`, or the push is rejected (it was, once).
- `portal-core` is **not** a workspace member: run its tests and clippy from `src-tauri/portal-core`; `--workspace` from `src-tauri` skips it. `cargo test` takes one filter before `--`; extra filters go after it.
- A hook blocks a bare `git diff`; use `--stat` or `| head -N`.
- Portal MCP `update` with a long `note` fails with the wrong error ("title less than 200 characters", #50/#577) — keep notes short. Pass `by` or the note is attributed to the task's assignee (an owner-assigned task would show the owner as author).
- This file is tracked in git; overwriting it shows as a modification.
- `.gitignore:97` ignores `.claude/qa/shots/` ("QA run artifacts … never tracked") yet 1,320 older shots are tracked and `.claude/qa/README.md` says shots are kept in git. This run's ~100 shots are therefore untracked-and-ignored, so the issue files cite images git will not carry. One of the two is stale; the owner has not decided which.
- Launching a QA dev instance: see `dev-restart-testing.md`; the working recipe is debug exe + vite on 1420 + CDP 9223 + RPC 18422 with `PORTAL_INSTANCE=2`. Fixtures are built through the instance's own RPC (`.claude/qa/scripts/mongo-fixture.mjs`, `redis-fixture.mjs`).
