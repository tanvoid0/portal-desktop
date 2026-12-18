---
id: QA-311
title: "Every page reload (header Refresh page) leaves the previous PowerShell and conhost running; they pile up under the app"
status: verified
severity: minor
kind: bug
area: terminal (process lifecycle)
mode: tauri
found: 2026-12-05
---

## Use case

Click the header's "Refresh page" (or F5) while the Terminal page is open, as a user does to "unstick" a view.

## Steps

1. Terminal open on dev instance 2 (one PowerShell tab). Count the app's `powershell.exe` children (Task Manager details, or the script below).
2. Click "Refresh page" three times.

## Expected

The tab's old shell is reused or ended; the count stays the same.

## Actual

Each reload starts a new PowerShell + conhost for the tab and leaves the old pair running with its tab id gone from the page: 70 -> 71 -> 72 -> 73 after three refreshes (a QA session reached 68 PowerShell and 69 conhost children). The old shells keep running whatever was queued in them. Navigating away from /terminal and back inside the app does NOT leak (count stayed 69), so it is the page unload/reload path that never kills the tab's process. Likely related to QA-309 (new shells start slower when dozens are alive).

## Evidence

`.claude/qa/shots/QA-311-before-terminal-page-after-refresh-2.png` (the page itself looks normal; the evidence is the process count in the script output).

2026-12-07, instance 2, second sighting on a project page (title: "Refresh page" on a project page leaves its hidden PowerShell running; they pile up and hold the project folder). The tester proposed `major`.

- Use case: open a project, refresh the app now and then.
- Steps: open a project page (Terminal tab not needed), click "Refresh page" in the top bar 3 times,
  count `powershell.exe` children of `portal_desktop.exe`.
- Expected: the old shell is closed or reattached; one shell at most.
- Actual: one more shell stays after every refresh (+2, +3, +4; +5 after opening its Terminal tab, which
  lists only "Terminal 1"). In-app navigation is fine (+1 while on the page, +0 after leaving). After
  this run's repeated reloads there were 129 `powershell.exe` children holding about 4.8 GB, and the
  deleted fixture projects' folders could not be removed ("Device or resource busy") until the shells
  were killed. Major because nothing seen in the project UI closes them.
- Not checked: whether the global Terminal page lists them, and whether quitting the app ends them.
- Likely place: `ProjectTerminal` mounts on every project page load; its shell is only closed on
  component teardown, which a webview reload skips.
- Shot: `.claude/qa/shots/QA-311-before-terminal-tab-after-reloads.png` (only one tab shown)

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-311-page-reload-leaves-old-shell-running.mjs <pid of instance 2's portal_desktop.exe>`

## Fix

Root cause: a webview reload skips every component teardown, so the shells the old page kept for its tabs were never ended. The tabs are restored under the same ids, so the new page cannot reattach them (the output they printed is gone) and they piled up, one more per reload (QA-311's counts: 70, 71, 72, 73).

Fix: `reapOrphanedShells()` runs once when `app-shell` mounts, whatever page is showing. It lists the backend's live shells and kills those that belong to a restored tab id and started before `performance.timeOrigin`. A reviewer then found three holes, closed in a follow-up: (1) two pages of one browser profile (`dev:web` in two browser tabs) share the stored tab ids, so the second page killed the first page's live shells; each page now holds a shared Web Lock `portal-terminal-page` for its life and a page that finds another holder leaves everything alone (a reload is not such a holder, its old page is gone); (2) the tab ids are noted by `rememberRestoredTabs()` at `app-shell` script init, before any terminal mounts and drops tabs older than 24 h through `cleanupStaleData`, so those tabs' shells are reaped too; (3) a kill that fails on a shell that exited a moment after it was listed is re-checked with `get_terminal_process` and counted as ended, not as "Could not close some shells".

Files: `src/lib/domains/terminal/services/orphanedShells.ts` and `orphanedShells.test.ts`, `src/lib/domains/terminal/index.ts`, `src/lib/components/layout/app-shell.svelte`. Commits 33f939cd and 07498ff5. Frontend only, no Rust change.

Checks: `npx vitest run src/lib/domains/terminal` 267 passed (orphanedShells 23); eslint `--max-warnings 0`, prettier and `pnpm check` (0 errors, 0 warnings) clean. Live (`dev:web`, headless Edge): three reloads each ended the previous PID and left one live shell per tab; a second page opened beside the first left the first's shell alive; after the second closed and the first reloaded, both orphans were reaped. Not run: the Tauri window (`dev:web` has none).

Known limits, left on purpose: the sweep compares the browser's `performance.timeOrigin` with the daemon's clock (same machine, so they agree; the mobile client never runs the sweep); a shell the old page was still creating at the moment of the reload looks newer than `timeOrigin` and survives; where `navigator.locks` is missing (an old webview) the guard answers "no other page".

## Verification

Verified. # QA-311 Every page reload leaves the previous PowerShell and conhost running

- Date: 2026-12-18
- Mode: dev:web (UI http://localhost:1420, dev daemon 18421, pid 42000), driven by Playwright in headless Edge (`channel: 'msedge'`). Not the Tauri window, no CDP. Fixes under test: 33f939cd + 07498ff5.
- Scripts (scratchpad `C:\Users\tanvo\AppData\Local\Temp\claude\s\086502835321\scratchpad`): `q311.mjs` (terminal page, 3 reloads, then two pages), `q311p.mjs` (project page), helpers `h.mjs`, `hh.mjs`.

## What I ran

Fresh browser context (empty localStorage), so my tab ids are mine only and the app's other live shells (tab ids e197eb, 6d118d and 7 more old ones from 12-15) were never in my page's tab set. After each step: live shells for my tab ids via `get_terminal_processes`, and the OS count of `powershell.exe` and `conhost`/`OpenConsole` children of the daemon (pid 42000).

1. Terminal page, one PowerShell tab, click header "Refresh page" 3 times, wait 20 s each:

| step | my tab live shells | powershell children of daemon | conhost/OpenConsole |
| ---- | ------------------ | ----------------------------- | ------------------- |
| loaded (baseline) | 1 (3da794) | 9 | 10 |
| after reload 1 | 1 (5a8f92, replaced) | 9 | 10 |
| after reload 2 | 1 (3c2f57, replaced) | 9 | 10 |
| after reload 3 | 1 (951487, replaced) | 9 | 10 |

Before the fix this went +1 per reload (70 -> 73 in the issue). Delta is 0 after every reload; each reload replaced the tab's shell with a new one and ended the old one.

2. Second browser tab beside the first (same browser profile, shares localStorage and tab ids):
   - A alone: 1 live shell for the tab. Open B (`/terminal`) beside it: 2 live shells for the tab (A's 951487 still running, B's own new shell 58c3b0). A's shell survived B opening: true.
   - Typed `echo qa311-A-still-alive` in A afterwards: History row exit 0. A still works.
   - Closed B (no teardown), reloaded A alone: back to 1 live shell for the tab (both A's old shell and B's shell reaped), powershell children 9, conhost 10.
   - Screenshots: `QA-311-after-two-pages-A.png`, `QA-311-after-two-pages-B.png`, `QA-311-after-reload-3.png`.

3. Second sighting (project page, 2026-12-07): the dev database had no projects, so I created a fixture `QA reload fixture` (folder `...\qa-batch-6-notes\QA reload fixture dir`) through the app's own projectService, then deleted both. On the project page the Overview tab no longer spawns a hidden shell (0 new shells across reloads). With the project's Terminal tab opened (1 shell, powershell children 8 -> 9) and 3 reloads: still exactly 1 live shell for the project tab each time (c4def2 -> 16c0df -> 6ca5cd -> cdeaab), OS powershell children stays 9. Screenshot: `QA-311-after-project-terminal-tab-reload-3.png`.

## Residuals (not failures)

- While two pages of the same profile are open, a reload of either leaves the old shell running by design (07498ff5: "a page that finds another holder leaves everything alone"). They are reaped on the next reload with a single page. I saw the extra shell for the same tab id while A and B were both open (count 2) and its removal on the solo reload. I did not test reloading B while A stays open.
- Not tested: quitting the app ends the shells (issue's "Not checked" line); the Tauri window path (Web Locks are the same API in WebView2 but I ran Edge).
- Intermittent overlay "Portal's dev app stopped ... Waiting for the dev app" (dev-app-gate dialog) covered the page in about 5 of my 12 runs, while the daemon was up (`/health` 200 in 2 ms, pid 42000 not restarted). It blocks clicks, once for longer than 30 s. vite answers 503 when its `daemonIsOurs()` check fails (vite.config.ts line ~119-125). Unrelated to the six fixes, but a candidate new issue for the dev:web gate. Shots of it: `QA-311-dialog-seen-reload1.png`, `QA-311-dialog-seen-reload2.png`. My scripts wait the dialog out.

## Cleanup

All shells I started were killed by tab id (no leaks, checked by start time); the 9 old shells (including e197eb and 6d118d) are untouched. Fixture project deleted (remaining QA fixtures: 0), fixture folder removed.
