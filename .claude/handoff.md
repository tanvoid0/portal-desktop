# Handoff: all QA branches merged into main, live tests still owed

_Written 2026-12-07 by the lead session. Older history, the open minor/polish list and process notes: `git show 4c9cd9de:.claude/handoff.md`._

## State

The owner said "merge and cleanup all branches and worktrees". All four branches are in `main` (`de8eb46b`): theme/drive, actions, terminal hooks, learning. **Nothing pushed.** The installed release is 0.26.1 from `de8eb46b` (installed 2026-12-07 by another session), so it already runs all of this, migration 000058 included.

Gates on the merged code: `pnpm check` 0 errors, vitest 712 passed, `cargo test` 881 (portal-core) and 63 (app) passed, `pnpm gen:types` no-op. Full `pnpm lint`: 0 errors (3222 warnings).

## Merged but not tested live (statuses stay `fixed`)

- QA-129, 199 (actions): package-manager pin, `foreach` fan-out, migration 000058.
- QA-312, 314, 315 (terminal): check Ctrl+C in Windows PowerShell and pwsh tabs, the branch once broke it. Last fix round (`e34b3651..28bf94c8`) not re-reviewed.
- QA-284, 290, 302, 303, 305 (learning): steps are in each issue's `## Fix`. Last two fix commits (`91fda7f5..0751604f`) not re-reviewed.
- QA-240, 350 (drive): need a spare drive. **Never copy to the real E: drive.**

QA-305 is in: learning stores every shell-reported command behind a best-effort secret filter (misses a secret passed as a plain argument or in an ordinarily named variable, does not rescan stored rows). To drop it: `git revert 0751604f 91fda7f5`. The owner has not said either way.

## Leftovers

- All QA worktrees and local branches are removed. `C:\build\portal-release\src` is left: it belongs to the release build.
- **Uncommitted in `main`, not ours:** `agents/transcripts.rs` and `lib.rs` from the "Claude session import log duplicates" session (compiles on the new `main`; its report says its tests passed), and `docs/development/INSTINCT_LIFECYCLE_PLAN.md`.
- Remote branches `claude/env-backup-feature-7db81b`, `feat/action-runs-viewer`, `feat/agent-platform-sidecar` on `origin` have no commits that `main` lacks. Left alone.
- The repo tracks a file under a folder literally named `~` (`~/.sdkman-native/sdk`), probably by accident.

## Open

- QA-198 waits for `transcripts.rs` to be committed. Also open: QA-191, 327, 328, 351, 352, 360, 370 and the older minor list.
- Portal MCP: new RPCs `set_project_package_manager_override`, `workflow_plan`, `pipeline_check` and field `ProjectResponse.package_manager_override` are not exposed (owner's call on the pin). Learning's privacy RPCs should stay unexposed.
