---
id: QA-294
title: Database Explorer never says where its sources come from or how to add one; the only button is "Open .db file..."
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
