---
id: QA-294
title: Database Explorer never says where its sources come from or how to add one; the only button is "Open .db file..."
status: verified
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

**Verdict: verified** (login-refused path tested with a mocked backend response; the vault button is desktop-only and untested)

Date: 2026-12-16. Mode: browser on http://localhost:1420 (real dev daemon behind vite). Playwright + Edge, 1280x800. Scripts: scratchpad t294.mjs, t294b.mjs, t294c.mjs.

#### What I ran
1. `/database` on the real dev data: read the header and tree.
2. Same page with `/rpc/db_list_sources` answered `[]` by a `page.route` in my own tab (the dev copy always has MongoDB (SDK service) and "Portal (this app)", and I cannot empty it).
3. Same page with one fake source `QA fake-postgres (Docker)` (id `docker:qa-fake-pg`, engine postgres) and `/rpc/db_list_tables` answered 500 with the backend's real wording for a refused default login (`...password authentication failed for user "postgres" - the default credentials didn't work, so this is a real password, not a down service. Save the real username/password as a vault credential for this connection.`). Docker is not running on this machine (`failed to connect to the docker API`), so a genuine refused login could not be produced; the mock only fakes the wire reply, the UI code path is the real one.
4. Clicked "Rescan sources" on the real page.

#### What I saw
- Header now has two buttons: "Rescan sources" and "Open .db file...". Under the title two paragraphs: "Sources are found for you: database services running from the SDK Manager, running Docker containers (Postgres, MySQL, MongoDB, Redis) and Database credentials saved in the vault. SQLite files you open by hand with "Open .db file..."." and "Not listed? Start the service or container and Rescan sources, or save a Database credential (engine, host, port, login) in the vault (Portal's desktop window). It is listed as its own source."
- Portal's own database now carries "Portal's own data, not a sample. Turn editing on only to change what Portal stores." above "Enable editing".
- No sources: empty state "No databases / Nothing was found. Open a SQLite file, start a database service or container and rescan, or save a Database credential in the vault." with an "Open .db file..." button.
- Refused login: the card shows the full red text without clipping (wraps in the narrow card) and a "Retry" button. The sentence names what to check: the default credentials did not work, it is a real password, save the real username/password as a vault credential. The "Save a vault credential" link button is gated by `backend.can('vault_status')`, which is false in the browser, so I could not see it. Rescan: fires `db_list_sources` (confirmed in network), no toast or spinner afterwards, tree unchanged.
- Console: only the 500s I mocked.

Screenshots: `D:\projects\portal-desktop\.claude\qa\shots\QA-294-after-database-sources.png`, `QA-294-after-database-no-sources-mocked.png`, `QA-294-after-database-failed-login-mocked.png`.

#### Not tested
- The "Save a vault credential" button (and "Unlock vault") in the desktop window, and a real Postgres/MySQL/Redis refusal.
- Rescan clearing a failed per-source query (needs a real failing source).

#### Notes
- Rescan gives no visible feedback when nothing changed (no toast, label stays). Not part of Expected.
