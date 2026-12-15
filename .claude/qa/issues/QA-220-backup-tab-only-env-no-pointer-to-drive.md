---
id: QA-220
title: "The project \"Backup\" tab backs up only .env files and does not point to the external drive copy"
status: verified
severity: minor
kind: ux
area: projects/[id] (Backup)
mode: tauri
found: 2026-11-30
---

## Use case

"I want to keep a copy of my project on an external drive."

## Steps

1. Open the project. Click Backup (the obvious word). Also check More.

## Expected

Either the tab is named "Env backup", or it links to "Copy this project to a drive".

## Actual

Only "Env file backup". No .env files here, so both backup and restore buttons are disabled. Nothing says a whole-project copy exists. It lives at Projects > Sync > External drive, three levels under a word ("Sync") I associate with git, on a page whose subtitle is "Back up env files, then pull and push every repo". More has no drive entry either.

Principle: information scent; the label that matches the goal should lead to it.

## Evidence

`.claude/qa/shots/QA-220-before-backup-tab-env-only.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the Backup tab held only EnvBackupSection, so nothing on the project page said a whole-project drive copy exists (it is the External drive tab of /projects/sync). Of the two answers in Expected, took the link (it is what the goal "copy my project to a drive" needs; a rename would only have made the tab honest, not led anywhere). The tab keeps the name "Backup".

Fix: new `ProjectDriveCopyCard` at the top of the Backup tab, "Copy this project to a drive" with an "Open drive copy" button. It sets `syncAll.tab = 'drive'` (the sync page keeps its tab in that singleton) and `goto('/projects/sync')`, so the page opens on the External drive tab. The card has its own `DesktopOnly command="drive_sync_status"` (the env section keeps its vault one), so a browser gets a message about drives, not the vault. The drive tab cannot preselect this project (selection is local to DriveSync), so the text says to tick it there.

Files: `src/lib/domains/projects/components/ProjectDriveCopyCard.svelte` (new), `src/routes/projects/[id]/+page.svelte`. The sync page itself is untouched.

Checks: eslint --max-warnings 0 and prettier --check on both files clean; `pnpm check` 0 errors, 0 warnings. Not driven live: no dev app was running (:9222 down, :1420 showed the waiting screen), so the tab was not clicked through.

Also touches QA-228 (same page file).

## Verification

2026-12-15, browser mode on the real DEV daemon: PARTIAL, left at `fixed`. The card and its button are `drive_sync_status`, a desktop-only command, so a browser cannot show them; CDP :9222 is down. Scripts: `node .claude/qa/scripts/QA-220.mjs`, `QA-220-sync.mjs`.

Seen: the Backup tab of `QA verify alpha` shows the drive section's own notice "Copy to an external drive is only in the Portal window / It reads and writes the drives attached to the computer Portal runs on." above the env one ("Env file backup is only in the Portal window"), so the browser message is about drives, not the vault (`.claude/qa/shots/QA-220-after-backup-tab-drive-card-browser.png`). /projects/sync has the tabs Projects, Environments, External drive and selects External drive on click (`QA-220-after-sync-external-drive-tab-browser.png`); in the code the tab is bound to `syncAll.tab`, which the button sets before `goto`.

Not seen: the "Copy this project to a drive" card itself, the "Open drive copy" button, and the landing on the External drive tab. Needs the real window with CDP (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 pnpm tauri:dev`); rerun `QA-220.mjs` there (it clicks the button and prints the selected tab).

### Round 2 (desktop window), 2026-12-15

Mode: the REAL desktop app, dev build and dev data, window open, CDP :9222. Fixture: project "QA Live Backup" (fake `.env` containing `QA_FAKE_VALUE=not-a-secret`) on a new folder under the session scratchpad; project and folder deleted afterwards. Scripts: `QA-220-live.mjs`, `QA-220-live-env.mjs`. No drive copy was started and no drive was chosen.

Result: **verified**.
- Backup tab: "Copy this project to a drive" is the first card, at the top (y 208 against 363 for the env block), with its one line of text ("Choose the drive and tick this project on the External drive tab of Sync.") and an enabled "Open drive copy" button. `QA-220-after-live-backup-tab-drive-card-on-top.png`.
- "Open drive copy" goes to `/projects/sync` and the External drive tab is the selected one (empty "Choose a drive..." state, "Copy / update selected (0)" disabled). Browser Back returns to the project with the Backup tab still selected. `QA-220-after-live-open-drive-copy-lands-on-external-drive.png`.
- The "Env file backup" block below is intact: Rescan found the fixture's `.env` ("QA Live Backup | .env | Not backed up"), "Back up new files (1)" and the row's "Back up" enabled, "Restore missing (0)" disabled. Clicking "Back up" opens the vault dialog "Set up your vault" (the dev vault has no master password; I did not set one, so the backup itself could not be completed and the vault gate is the expected path). `QA-220-after-live-env-block-back-up-works.png` shows that dialog (the file name was chosen before the vault answer was known).

Not covered: a completed env backup and restore (needs a vault master password, not set in dev data); a real drive copy (not run, by instruction).

Seen, not filed: nothing new on this tab.
