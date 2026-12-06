---
id: QA-205
title: On the External drive tab the main button is still "Sync all", which syncs git repos, not the drive
status: verified
severity: minor
kind: ux
area: projects/sync
mode: tauri
found: 2026-11-30
---

## Use case

Mirror projects to the external drive.

## Steps

1. Projects > Sync > External drive.

## Expected

The primary action on the tab concerns the drive, or the git sync button is not shown there.

## Actual

The page header keeps the large primary "Sync all" button and the subtitle "Back up env files,
then pull and push every repo". It is the most prominent control on a tab about copying to a
drive, above "Copy / update selected". Pressing it starts env backup and git sync of every
project. Not pressed. From code (`routes/projects/sync/+page.svelte` `start()`), there is no
confirmation step beyond the vault unlock, and a snapshot password only when cloud sync is set up.

Why needs-decision: whether the header action is per-tab is a design call.

## Evidence

`.claude/qa/shots/QA-205-before-sync-all-on-drive-tab.png` (fake drive backend)

## Repro

Manual, view only.

## Fix

Root cause: the page header on `/projects/sync` was one fixed set of actions for all three tabs, so the git "Sync all" (env backup, then pull and push every repo), its follow-ups and the git subtitle stayed on the External drive tab, above the drive's own "Copy / update selected". Fix per the owner decision (per-tab header action):

- New `syncHeader(tab)` (`projects/utils/syncTabs.ts`) decides per tab: the header description, and whether the git actions (Sync all, Apply all ready, Open all in Coder) show. Only the Projects (git) tab has them; the drive and Environments tabs get their own one-line description ("Mirror your projects to an external drive").
- The drive tab's primary header button is now "Copy / update selected (N)" (Stop while a bulk copy runs). The selection and the copy job live in `DriveSync`, so it hands its header snippet up through a new required `onActions` callback prop (set on mount, cleared on unmount; required so a caller that omits it fails `pnpm check` instead of getting a tab with no way to start a copy) and the page renders it in `PageHeader`. The toolbar keeps the "Copying n of N", "N need attention" and "Checking" text.
- Cancel for a running Sync all still shows on every tab (the progress bar above the tabs does too), so a run started on the Projects tab can be stopped from the drive tab.
- `start()` needed no change: it is now only reachable from the Projects tab button.

Files: `src/routes/projects/sync/+page.svelte`, `src/lib/domains/projects/components/DriveSync.svelte`, `src/lib/domains/projects/utils/syncTabs.ts` (+ `syncTabs.test.ts`).
Checks: `vitest --project server` on the new test (3 pass); `pnpm check` 0 errors (123 existing warnings, none new); `pnpm lint` exit 0 (prettier clean, eslint 0 errors, only the repo's existing prefer-const warnings on $props(), shadcn check passed).
Not run live (no app started): on `/projects/sync`, drive tab shows no "Sync all" and a primary "Copy / update selected (0)" (disabled until a project that needs copying is ticked); Projects tab still shows "Sync all"; Environments tab shows no header button; start a Sync all, switch to the drive tab, Cancel is still there.
Other ids: none.

## Verification

2026-12-07, tauri (throwaway instance 2, vite from the worktree at `9a0647e3`, debug exe `D:\build\qa-exe-main`). **Verified.** Scripts in the main checkout: `QA-205-verify.mjs` (18 of 18), `QA-205-verify-drive-copy-enable.mjs` (4 of 4), `QA-205-verify-min-window.mjs`.

- Projects tab: "Sync all" and the subtitle "Back up env files, then pull and push every repo", as before.
- External drive tab: no "Sync all" anywhere on the page, subtitle "Mirror your projects to an external drive", one header button "Copy / update selected (0)", disabled. With drive E: chosen and one "Not on drive" project ticked it read "(1)" and was enabled; unticked, back to "(0)" and disabled. Not pressed.
- Environments tab: "Back up and restore the env files of your projects", no header button.
- Seven further tab switches left no stale or missing button. At 1024x600 the button stays inside the window with no sideways scroll; dark theme reads correctly. No console errors.
- Not tested: nothing in the "Sync all" family was pressed and no copy was started, so "Apply all ready", "Open all in Coder", Cancel of a running Sync all from the drive tab, and "Stop" during a bulk copy were not seen live.

Shots: `QA-205-after-projects-tab-header.png`, `QA-205-after-drive-tab-header.png`, `QA-205-after-environments-tab-header.png`, `QA-205-after-drive-tab-one-ticked.png`, `QA-205-after-drive-tab-1024x600.png`, `QA-205-after-drive-tab-dark.png`.

## Owner decision (2026-12-06)

Per-tab header action: on the External drive tab the primary action is the drive action ('Copy / update selected'); 'Sync all' (git repos + env backup) appears only on the Git tab.
