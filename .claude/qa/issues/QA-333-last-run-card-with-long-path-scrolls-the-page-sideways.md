---
id: QA-333
title: "Actions > History: the \"Last run\" card with a long project path makes the whole page scroll sideways"
status: fixed
severity: minor
kind: bug
area: projects/actions
mode: tauri
found: 2026-12-07
---

## Use case

Read why a run was refused.

## Steps

1. Have a project at a long path, window 1280x800.
2. Run a fan-out workflow whose `items_file` is missing.

## Expected

Path and error wrap inside the card.

## Actual

The path runs past the card, the main pane scrolls horizontally (65 px) and can cut off the page title and tabs; the error box has its own horizontal scrollbar (68 px).

## Evidence

`.claude/qa/shots/QA-333-before-last-run-card-overflows.png`

Likely place: `LastRunCard.svelte` (path in the card description has no `break-all`).

## Repro

manual - steps above

## Fix

Root cause: LastRunCard passed "<Failed> · <path>" as a plain description; a long path with no break point widened the card header's implicit grid track, so the card and the page scrolled sideways, and the error/output `<pre>` blocks got their own horizontal scrollbar from the same unbroken text.
Fix: the path is rendered in a `break-all` span via the description snippet, and the error and output blocks get `break-words`.
Files: src/lib/domains/actions/components/LastRunCard.svelte. Fixed together with QA-215 (same folder, same cluster).
Checks: prettier --check, eslint --max-warnings 0 and check-shadcn-ui on the touched files; `pnpm check` 0 errors / 0 warnings; vitest src/lib/domains/actions green (new tests in failure.test.ts, runOutput.test.ts); cargo test execution_service:: (24 passed) and cargo clippy --all-targets -D warnings for portal-core, run on a scratch copy with database_explorer/mongo.rs at HEAD (another session's uncommitted mongo.rs does not compile right now). Not run live: no dev instance was allowed, so the tester should re-check in the app.

## Verification

<!-- qa-tester -->
