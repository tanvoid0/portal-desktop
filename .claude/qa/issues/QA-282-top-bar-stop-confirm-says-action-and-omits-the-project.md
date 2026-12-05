---
id: QA-282
title: "Top-bar stop confirm says \"(action)\" and does not name the project"
status: verified
severity: polish
kind: copy
area: shell (running bar)
mode: tauri
found: 2026-12-04
---

## Use case

Stop a running command from the top bar.

## Expected

"Stop npm run dev in <project>? ..." in the user's words. Two runs of the same command in different projects must read differently.

## Actual

"Stop npm run dev? This ends npm run dev (action). It cannot be resumed." "(action)" is an internal word and the project is not named.

## Evidence

`.claude/qa/shots/QA-212-after-stop-confirm.png`.

## Repro

manual - start a dev script on a project, click the red stop square in the top bar.

## Fix

Root cause: two things. (1) The confirm text was `This ends ${title} (${detail})`, and a run job's `detail` was `r.projectName ?? r.kind`; an action run (a dev script) is started with a working directory and no project id (`ScriptExecutionService::execute_script` sets no `project_id`), so the backend never sends `projectName` and `detail` fell back to the internal word `action`. (2) The title and the stop button's label only used the command, so the same command in two projects read identically.

Fix: where the run is registered (`backgroundJobs.start` sync) the project is now resolved: the backend's `projectName` when present, otherwise the project whose folder equals the run's working directory (same exact-folder rule as the project Actions tab and `/pipeline-runs`), via the cached projects query (`queryClient.fetchQuery` on `queryKeys.projects.all`, only when a run needs it, a failed lookup does not hide the runs). The job gets a new `projectName` field and `detail` is that name or nothing (no more `action`). New pure helper `jobText.ts`: `stopPrompt` gives "Stop npm run dev in apps?" / "This ends npm run dev in apps. It cannot be resumed.", and falls back to "Stop npm run dev?" when no project can be told; jobs without a project (scan, sync, download) keep their old "(progress text)" wording. The stop button's `aria-label`/`title` use the same label ("Stop npm run dev in apps").

Files: `src/lib/domains/shared/jobs/jobText.ts` (new), `src/lib/domains/shared/jobs/jobText.test.ts` (new, 9 cases), `src/lib/domains/shared/jobs/backgroundJobs.svelte.ts`, `src/lib/components/layout/BackgroundJobsTray.svelte`. No Rust change.

Checks: `pnpm exec vitest run src/lib/domains/shared/jobs/jobText.test.ts src/lib/domains/coder/utils/sessionList.test.ts` 22 passed. `pnpm lint` passed (prettier clean, eslint 0 errors, shadcn UI check passed). `pnpm check`: 52 errors, none in touched files, all the worktree's missing SvelteKit route types (`./$types`, implicit-any `url`/`params`); with the junctioned node_modules, `$lib` resolves to the integ tree, which lacks the new `jobText.ts`, so I re-ran check with a temporary relative import in the tray (0 errors in the touched files) and restored the `$lib` import. The live app was not run, so the confirm text itself was not seen on screen. Note: the tray's detail column for a run with no matching project is now empty instead of "action".

Also covers: nothing else open. Does not touch `ProjectCommands.stopJob` (project page confirm, project is implied there).

Worktree: `D:/projects/portal-desktop-qa-nextA`, branch `fix/qa-280-282-coder-crash-and-copy`, changes uncommitted.

## Verification

2026-12-05, mode tauri (instance 2, rpc :18422). Fixtures: projects "QA Run A" and "QA Run B" (folders with a package.json whose `dev` script prints a tick every second), plus a third folder that is not a project (`qa-noproj`, started through the app's own `execute_script` rpc with `workingDirectory`).

Started `npm run dev` in A and B from each project's Run button, and in the non-project folder. Top bar collapsed to one row with "+2"; expanded it (`QA-282-confirms.mjs`):

| top-bar stop button | confirm |
| ------------------- | ------- |
| aria-label/title "Stop npm run dev in QA Run A" | "Stop npm run dev in QA Run A? This ends npm run dev in QA Run A. It cannot be resumed." |
| "Stop npm run dev in QA Run B" | "Stop npm run dev in QA Run B? This ends npm run dev in QA Run B. It cannot be resumed." |
| "Stop npm run dev" (folder is not a project) | "Stop npm run dev? This ends npm run dev. It cannot be resumed." |

No "(action)" anywhere; the two project runs read differently; the project name also shows in the row's detail column. Shots `.claude/qa/shots/QA-282-after-stop-confirm-with-project.png`, `QA-282-after-stop-confirm-run-a.png`, `QA-282-after-stop-confirm-no-project-2.png`, `QA-282-after-top-bar-three-runs-2.png`. Then confirmed Stop on all three through the top bar (`qa-stop-all-runs.mjs`): runs show "cancelled / Stopped by user", the tray is empty, no `tick.js` node process is left.

Result: fixed. Not reproduced, mentioned for the coder: in the first script run the Run click on QA Run A's page did nothing (no run started) while B's started; a later single run on A worked every time. Looked like the click landing before the page had finished rendering, not filed.
