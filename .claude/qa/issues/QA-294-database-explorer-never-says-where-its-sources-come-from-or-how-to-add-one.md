---
id: QA-294
title: Database Explorer never says where its sources come from or how to add one; the only button is "Open .db file..."
status: fixed
severity: minor
kind: ux
area: database
mode: tauri
found: 2026-12-04
---

## Use case

A newcomer who has never used the page wants to look at their own database.

## Steps

1. Sidebar > Database.
2. Read the page: title, subtitle, sidebar tree, right pane.

## Expected

A line on what the page is for and how to add a source (connection string, credential, Docker container...), or a visible "Add source" action.

## Actual

- Title "Database Explorer | SQLite, Postgres, MySQL, MongoDB and Redis sources" is a list of supported engines, not a first step.
- The tree already holds "MongoDB (SDK service)", "Portal (this app)" (SQLite) and "fintrail-postgres (Docker)". Nothing says these were auto-found from the SDK manager and Docker, so a user with different sources cannot tell why theirs is missing or how to get it listed.
- The only action is "Open .db file...". There is no "Add connection".
- "Portal (this app)" is Portal's own database with an "Enable editing" switch, offered with no warning that it is the app's own data.
- The Postgres source shows a red error ending "Save the real username/password as a vault credential for this connection." There is no link or button to do that, and the text is clipped by the narrow card (QA-233 covers the missing Retry/Unlock; this is the missing "how").
- The right pane just says "Select a table or view." (QA-231).

Principle: empty/first-run state should teach the next step.

## Evidence

`.claude/qa/shots/QA-294-before-database-no-way-to-add.png`.

## Repro

Manual, steps above. Related: QA-233, QA-231, UX-021.

## Fix

Commit 9df07eae. `SourceNode.svelte`, `src/routes/database/+page.svelte` and the new `utils/sourceHints.ts` (with tests): the Explorer now says where its sources come from and how to add one (Rescan re-runs discovery, `db_list_sources` rediscovers on each call), and a failed login for Postgres, MySQL or Redis names what to check (`DEFAULT_CREDS_HINT`). A reviewer asked for an extra sentence about the Query tab to be removed because it is wrong for Mongo and Redis sources (QA-231 and QA-247 territory).

Checks 2026-12-15: svelte-check 0 errors 0 warnings, eslint and prettier clean, full pnpm lint exit 0, vitest 149 files / 1380 tests pass (2 unhandled errors from terminalStore.test.ts, a teardown race in wide runs only, in no changed file). A reviewer read the diff; its findings were fixed. Not yet tried in the running app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
