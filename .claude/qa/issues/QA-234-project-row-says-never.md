---
id: QA-234
title: "Project list rows show a bare \"never\" (tooltip: \"stale\")"
status: verified
severity: polish
kind: copy
area: projects
mode: tauri
found: 2026-11-30
---

## Use case

Understand my project list.

## Steps

1. Add a project, look at its row, hover the word.

## Expected

"No activity yet" or "Never opened", whichever is meant.

## Actual

"never", with no noun. The tooltip says "stale", which sounds like a problem with a project I added seconds ago. It still said "never" after I had run actions in it.

Principle: labels are complete thoughts.

## Evidence

`.claude/qa/shots/QA-234-before-never-label.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: row and card built the label inline as `lastSeen ? relative time : 'never'`, and the tooltip echoed `activity_status`, which is only the `'stale'` fallback when there is no timestamp. New `describeProjectActivity` in display.ts is the one source for both: no timestamp gives "No activity yet" with the tooltip "No activity recorded for this project yet"; with a timestamp the tooltip is "<status> · last activity <when>" as before. Row column widened w-24 to w-28 so the longer text is not truncated.

Files: `src/lib/domains/projects/utils/display.ts`, `src/lib/domains/projects/utils/display.test.ts`, `src/lib/domains/projects/components/ProjectRow.svelte`, `src/lib/domains/projects/components/ProjectCard.svelte`.

Checks: eslint --max-warnings 0 and prettier --check clean; vitest display.test.ts 5 passed; `pnpm check` 0 errors 0 warnings.

Not changed: "still said never after I ran actions" is data, not copy. `last_opened` is written only by open_project and `last_activity` comes from the discovery scan, so running actions does not move either. Whether running an action should count as activity is a product/backend call; raise it as a separate item if wanted.

Follow-up 2026-12-19 (decided: yes, running an action counts as activity): `ProjectRepository::touch_activity` sets `last_opened` (not `open_count`) at run start in `ExecutionService::execute_steps`, using the run's project id or the deepest project path containing its cwd. Covered by `run_keeps_env_names_only_and_touches_its_project`. A failure is logged as a warning, not shown. Not seen live.

## Verification

2026-12-15, browser mode on the real DEV daemon. Script: `node .claude/qa/scripts/QA-234.mjs`.

Created a project with no activity: the list row reads "No activity yet" (`QA-219-after-one-project-row.png`, `QA-234-after-row-tooltip-2.png`) and the grid card reads "No activity yet" (`QA-234-after-card-tooltip-2.png`). Both carry the tooltip (native `title`) "No activity recorded for this project yet", not "stale". The text is not truncated in the w-28 column (83px label). Not exercised live: the with-timestamp wording (needs a project the discovery scan has dated); only covered by the unit test. Console clean.

Follow-up 2026-12-19, browser mode on the dev daemon 18421: before a run `last_opened` null and `open_count` 0; after running the action `last_opened` was set and moved forward on the Re-run; `open_count` stayed 0. Opening the project page alone did not set it. Not covered: the project list row text (rpc data only). Notes: `qa-batch-11-notes\B.md`.
