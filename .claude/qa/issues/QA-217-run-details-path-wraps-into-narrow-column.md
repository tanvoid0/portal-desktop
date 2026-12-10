---
id: QA-217
title: "Run details wraps the folder path into a narrow column and pushes the output off screen"
status: verified
severity: polish
kind: ux
area: pipeline-runs, projects/[id] (History)
mode: tauri
found: 2026-11-30
---

## Use case

Read a run at a small window size.

## Steps

1. Open a run of a project with a long folder path, window 1024x600.

## Expected

Path on one truncated line (full on hover) across the whole pane.

## Actual

The path shares a row with the status badge and icons and wraps over about a dozen lines (six at 1280x800). Command and output start below the fold.

Principle: hierarchy; secondary metadata must not outweigh the content.

## Evidence

`.claude/qa/shots/QA-217-before-path-column-1024.png`, `.claude/qa/shots/QA-217-before-path-column-1280.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the folder path sat in the left column of the title row next to `shrink-0` badges and icon buttons, so it got whatever width was left and wrapped (`break-all`) into a column of a few characters.
Fix: the path is now its own full-width line under "Run details", one truncated line with the full path as tooltip; the title row can wrap at very narrow widths.
Files: src/lib/domains/actions/components/ActionRunDetail.svelte (the pane in History, the Action Runs rail and /pipeline-runs/<id> all use it).
Checks: prettier --check, eslint --max-warnings 0 and check-shadcn-ui on the touched files; `pnpm check` 0 errors / 0 warnings; vitest src/lib/domains/actions green (new tests in failure.test.ts, runOutput.test.ts); cargo test execution_service:: (24 passed) and cargo clippy --all-targets -D warnings for portal-core, run on a scratch copy with database_explorer/mongo.rs at HEAD (another session's uncommitted mongo.rs does not compile right now). Not run live: no dev instance was allowed, so the tester should re-check in the app.

## Verification

2026-12-10, mode tauri (dev instance 2, CDP :9223, HEAD d9233e11)

Fixture "QA run details long path": a 196-character folder (two 60-70 character segments without spaces). Ran a failing action there, then `node .claude/qa/scripts/QA-216-217-218-view.mjs <id> <shot> <w> <h>` (the run's own page `/pipeline-runs/<id>`) and `QA-217-218-history-pane.mjs` (Actions > History pane inside the project), at 1024x600, 1280x800 and 1920x1080, light and dark.

- The folder is its own line under "Run details": one line (23 px high) at every size, truncated with an ellipsis at 1024 and 1280, shown in full at 1920; the full path is the tooltip (`title`). The status badge and open/close icons stay on the title row; Re-run, Run in terminal, Copy command, Copy output sit on the next row; command and output start right below. No sideways scroll anywhere.
- In the History pane at 1024 (rail on top, pane below its column) the path is also one truncated line (`QA-217-after-history-pane-long-path-1024.png`, dark `QA-217-after-history-pane-long-path-1280-dark.png`).
- Run page: `QA-217-after-long-path-run-details-1024.png`, `-1280.png`, `-1920.png`.
- Side finding at the same window sizes, filed separately: QA-380 (long path squeezes the project name in the page header), QA-379 (History pane).

Result: verified.
