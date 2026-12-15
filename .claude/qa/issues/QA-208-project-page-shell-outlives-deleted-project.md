---
id: QA-208
title: Opening a project page starts a shell in its folder that stays after the project is deleted and keeps the folder locked
status: verified
severity: minor
kind: bug
area: projects / terminal
mode: tauri
found: 2026-11-30
---

## Use case

Look at a project, remove it from Portal, then delete or move its folder.

## Steps

1. Create a project on an empty folder and open `/projects/<id>` (overview; do not click Terminal).
2. Delete the project (here via `delete_project`).
3. Delete the folder in the file system.

## Expected

No shell is left behind (or none is started until the Terminal tab is opened), and the folder can
be deleted.

## Actual

Visiting the overview adds a tab "<name> Terminal 1" with a live `processId` to the persisted
terminal state. It survives the project's deletion, is not shown on `/terminal` (only the global
tab is), and removing the folder fails with EBUSY until the app restarts. Calling
`kill_terminal_process` with that tab's processId returned without error, yet the folder stayed
locked and a PowerShell child of the app, started 5s after the folder was made, was still
running (matched by time; Windows does not expose its cwd).

## Evidence

`.claude/qa/shots/QA-208-before-terminal-tab-of-deleted-project.png` (only the global tab is
visible), repro output `folder removable: EBUSY`.

## Repro

`node .claude/qa/scripts/QA-208.mjs` (own temp project; leaves one locked empty temp folder
until the app restarts)

## Fix

Root cause: bits-ui `Tabs.Content` mounts its children while the tab is hidden, so `ProjectTerminal`
mounted with the page, created the "<name> Terminal 1" tab and its `TerminalSession`/xterm, which spawns
the PTY shell in the project folder. A full reload of the page (the repro's `goto`) never runs the
unmount that kills that PTY, so it stayed and held the folder. `kill_terminal_process` with the tab's
`processId` was a no-op: that id is the store's own record id, not the backend PTY's UUID (the PTY is
killed when the terminal component unmounts). Separately, nothing removed a deleted project's persisted
terminal tabs.

Fix:
- `projectDetail.svelte.ts`: `terminalMounted`, true from the first visit to the Terminal tab (per project)
  and then kept, so the shell survives tab switches; `+page.svelte` renders `ProjectTerminal` only under
  it. Opening the overview now starts no shell. Second round: the page instance is reused across projects, so
  the "opened" mark is now forgotten as soon as another project is shown (`terminalOpenedAfter` in
  `utils/terminalMount.ts`, written from the effect under `untrack`): terminal of project 1, then project 2,
  then project 1's overview no longer starts a shell there. Test `terminalMount.test.ts` walks that sequence.
- `projectService.deleteProject` (the one path of the detail page, the list and Unavailable projects)
  closes the project's terminal tabs through `terminalActions.closeTabsForResource('project', id)`, loaded
  on demand so the terminal store is not pulled in at import. `closeTabsForResource` (had no callers; it
  only marked processes stopped and left the tabs) now closes each tab as the close button does
  (process record, saved session, command history).

Files: `src/routes/projects/[id]/+page.svelte`, `src/lib/domains/projects/state/projectDetail.svelte.ts`,
`src/lib/domains/projects/utils/terminalMount.ts` (+ test), `src/lib/domains/projects/services/projectService.ts`
(+ `projectService.delete.test.ts`: delete -> `closeTabsForResource('project', id)`, and not when the delete
fails), `src/lib/domains/terminal/stores/terminalStore.ts` (+ `terminalStore.test.ts`).

Checks: see the report to the lead (vitest, eslint, prettier, `pnpm check`). `QA-208.mjs` not rerun (needs the
live app).

Not covered: a shell started on the Terminal tab and then orphaned by a hard webview reload is still not
killed by the app (pre-existing, not part of this report); the repro does not reach it any more because the
overview starts no shell.

## Verification

2026-12-15. Mode: browser UI on http://localhost:1420 backed by the real DEV daemon :18421 (`pnpm dev:web`, no window, no CDP). Fixtures: throwaway "QA Verify ..." projects under the session scratchpad, all removed afterwards.

Partially verified, left `fixed`: the part that needs the desktop window is not covered.

Browser mode (dev daemon, `node .claude/qa/scripts/QA-208-verify-browser.mjs`): created project "QA Verify Shell", read the persisted `portal-terminal-state` tabs for it. Before visiting: none. After opening the overview: none (3 s and 6 s). After the Actions tab: none. After opening the Terminal tab: one "QA Verify Shell Terminal 1" record (so the shell is created on demand and not on the overview). After deleting the project from the Projects list and reopening /terminal: none (the tab record is closed with the project). Fixture project deleted.

Not covered: the live PTY. Terminal commands are desktop-only (`desktop_only` here), so I could not see a real shell start or stop, nor that the project folder can be deleted afterwards (the original EBUSY symptom). Needs the window: `node .claude/qa/scripts/QA-208.mjs` on the desktop app (CDP :9222).

After: `.claude/qa/shots/QA-208-after-terminal-tab-opened-on-demand.png`

### Round 2 (after the rework), 2026-12-15

Mode: browser UI on http://localhost:1420 with the restarted dev daemon :18421 (no window, no CDP). Throwaway "QA V2 ..." projects created through the Create Project form, all deleted afterwards. Re-ran the browser-mode check and the new sequence: `node .claude/qa/scripts/QA-208-verify-round2.mjs` (A Terminal tab, then B overview, then A overview, then browser Back twice; navigation through the Projects list) and `QA-208-verify-round2-direct.mjs` (the same with direct project-to-project link clicks, no list in between; a window marker confirms no page reload). `QA-208-verify-browser.mjs` from round 1 still applies.

Result: the rework holds, status left **fixed** (the live shell is not covered).
- A overview: no terminal tab record, 0 terminal (xterm) nodes. A Terminal tab: one record "QA V2 Shell A Terminal 1", 14 xterm nodes (the terminal component is mounted).
- Then B overview (both navigation styles): no tab record for B and 0 xterm nodes. Back on A's overview: A still has its one record, no terminal mounted, no second tab. Browser Back/Forward the same.
- No terminal component mounts on any overview, which is what spawns the PTY; round 1's checks (nothing on the Actions tab, project delete closes the record) are unchanged.

Not covered: a real shell in the desktop window and the original symptom (folder stays locked, EBUSY after deleting the project). Terminal commands are `desktop_only` here, so I cannot see a PTY start or stop. To close it: `node .claude/qa/scripts/QA-208.mjs` against the desktop app (CDP :9222), or the owner can open a project overview, delete the project and delete its folder.

After: `.claude/qa/shots/QA-208-after-r2-other-project-overview-no-terminal.png`

### Round 3 (desktop window, the half that was missing), 2026-12-15

Mode: the REAL desktop app, dev build and dev data, window open, CDP :9222 (dev app pid 31960, backend :18421). Throwaway projects "QA Live Shell A/B/C/D" on new folders under the session scratchpad, all deleted afterwards. A shell was detected two ways: the backend's own PTY list (`get_terminal_processes`, which carries the working directory each PTY was started in) and the process tree of the dev app (`Win32_Process`; Windows does not expose a cwd, so the folder lock was also tested by renaming the folder). Scripts: `QA-208-verify-live.mjs` (main run), `QA-208-verify-live-page-delete.mjs`, `QA-208-verify-live-return.mjs`, `QA-208-verify-live-orphan.mjs`.

Result: **verified**.
- A overview (full page load, 8 s): no PTY in A's folder, no child process under the app, no tab record, 0 xterm nodes, folder rename succeeds. `QA-208-after-live-overview-no-shell-3.png`.
- Terminal tab: exactly one PTY in A's folder (one `powershell.exe` under the app), one tab record "QA Live Shell A Terminal 1", folder rename now fails with EBUSY (the shell holds it, as expected while it is open). Overview tab and back to Terminal: same PTY id and pid, no second shell. `QA-208-after-live-terminal-tab-one-shell-3.png`.
- Other project's overview (client-side navigation) and back to A's overview, then browser Back/Forward: no PTY for B, no xterm nodes, no new shell for A. Leaving A's page ends A's shell (PTY status `killed`, as the Fix describes: the terminal component unmounts); coming back to the overview starts nothing.
- Delete A from the Projects list: no PTY left, no process left, A's tab record gone, folder renamed and then deleted from disk without a lock. `QA-208-after-live-project-deleted-shell-gone.png`.
- Delete from the project's own page (More > Delete project) while the Terminal tab shell is live: PTY `killed`, tab record gone, folder rename succeeds. `QA-208-after-live-delete-from-own-page-shell-gone.png`.
- Neighbourhood: Terminal tab, leave the project, come back and open Terminal again: one new working shell is started (new PTY, the old one stays `killed`), no extra shell on the overview in between. `QA-208-after-live-terminal-tab-second-visit.png`.

Not part of this fix (seen, not filed): a shell started on the Terminal tab and then orphaned by a full page reload (`page.goto`) stays running, and deleting the project afterwards does not end it; the folder stays EBUSY (`QA-208-after-live-orphan-after-reload-delete.png`). This is the case the Fix lists under "Not covered" and matches QA-311. I ended that own throwaway PTY through the app (`kill_terminal_process` with the PTY uuid from `get_terminal_processes`), after which the folder was free. Also, my page loads of `/terminal` each left a global "Terminal 1" shell (empty cwd) running under the dev app; those are the owner's global tab and were left alone.

Fixtures cleaned: all four projects deleted, all folders removed, no QA PTY running.
