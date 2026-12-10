---
id: QA-333
title: "Actions > History: the \"Last run\" card with a long project path makes the whole page scroll sideways"
status: verified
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

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11)

Fixture "QA run details long path" (196-character folder), workflow "QA Fan Missing" (fan-out over `items_file: missing-list.txt`, which does not exist), run from the Actions catalog with `node .claude/qa/scripts/QA-215-332-333-run.mjs "QA run details long path" "QA Fan Missing" QA-333-after-last-run-card-long-path 1280x800 1024x600`. The run is refused ("Cannot expand workflow ... The system cannot find the file specified. (os error 2)") and History shows the "Last run" card. At 1280 and at 1024: the folder path wraps inside the card header, the error text wraps inside its box, no element scrolls horizontally (`mainScrollsX` false, `docScrollsX` false, no overflowing child), page title and tabs stay in place. (The shots were taken a second after the card appeared, while the panel still said "Running…" and the rail "Loading history…"; the card is complete.) Shots `.claude/qa/shots/QA-333-after-last-run-card-long-path-1280.png`, `QA-333-after-last-run-card-long-path-1024.png`.

Result: verified.
