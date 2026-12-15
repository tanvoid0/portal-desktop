---
id: QA-298
title: A dev server I stopped on purpose is labelled "cancelled" (warning icon), with no confirmation, and the project Overview forgets it ever ran
status: verified
severity: minor
kind: copy
area: projects/[id] / pipeline-runs
mode: tauri
found: 2026-12-04
---

## Use case

Run `npm run dev` from the project page, stop it, and find the run later.

## Steps

1. Project > Overview > Start > Run. Output appears under "View output" (good).
2. Stop it from the top bar red square (confirm names the project: good).
3. Look at the Action Runs page, the project Overview and Actions > History.

## Expected

A stopped dev server reads as "stopped" (it ran fine for a minute), and the Overview shows the last run ("Last run: stopped, 1m 1s").

## Actual

- Action Runs and Actions > History show a yellow "cancelled" badge with a prohibited-sign icon, the same wording and look as a run that was aborted by an error. No toast after pressing Stop.
- A running dev server row reads "npm run dev 1/1 ... No estimate yet" and repeats the command twice; "1/1" and "No estimate yet" mean nothing for a server that never ends.
- After stopping, the project Overview "How to run this" goes back to a plain Run button; nothing says it ran, how long, or links to the log. The run is only findable via sidebar Action Runs or Actions tab > "History (1)".
- History copy is circular: "Script executions for this project (Actions runs)". The same command is called "Start" on Overview and "Dev Server" in the Actions catalog.
- The run list says "Right-click a run to stop, re-run or open it in a terminal" - there is no visible menu button on the row, so the actions are invisible to mouse-only discovery and unreachable by keyboard.

Principle: speak the user's words (stopped, not cancelled); feedback after every action.

## Evidence

`.claude/qa/shots/QA-298-before-stopped-run-says-cancelled.png`, `.claude/qa/shots/sweep-action-runs-list-running.png`, `.claude/qa/shots/sweep-topbar-stop-confirm.png`.

## Repro

Manual, steps above. QA fixtures: project "qa-enduser-app" (folder under scratchpad/enduser).

## Fix

Commit 29224251. New `actions/runStatus.ts` (`runDisplayStatus`: a run the user stopped reads "stopped" with the CircleStop icon; a cancel that carries its own reason keeps "cancelled" with Ban) and `actions/lastRun.ts` (the project Overview keeps and shows the last run, a stopped one included). Used by `ActionRunDetail`, `ActionRunList`, `LastRunCard`, `ReleaseCard`, `RunHistoryCard`, `WorkflowTree`, `RunProgressBar` (new `errors` prop so badge, tree and tooltips agree), `ExecutionMonitor`, `PipelineRunHistoryList`, `StepLogViewer`, `ProjectCommands`, the `/pipeline-runs` page (Stopped and a new Cancelled filter) and the release page. `stepGraph.ts` carries each step's error. Compact bar keeps the step name; the meaningless "0%" for a one-step run with no estimate is gone.

Not checked: whether the issue's "with no confirmation" part needs a confirm before a stop. The tester should read Expected and say.

Checks 2026-12-15: svelte-check 0 errors 0 warnings, eslint and prettier clean, full pnpm lint exit 0, vitest 149 files / 1380 tests pass (2 unhandled errors from terminalStore.test.ts, a teardown race in wide runs only, in no changed file). A reviewer read the diff; its findings were fixed. Not yet tried in the running app.

## Verification

**Verdict: verified**

Date: 2026-12-16. Mode: browser on http://localhost:1420 (real dev daemon behind vite; runs execute on the daemon). Playwright + Edge, 1280x800. Scripts: scratchpad t298a-l.mjs.

#### Fixture
Project `QA portal` (id 59) in a scratchpad folder with a `package.json` (`dev` = `node server.js`, a process that prints a tick every second, never ends), start command `npm run dev`, test command temporarily `npm run dev` for the workflow test. Deleted at the end.

First attempt note: with `start_command` = `node -e "..."` and no package.json the Overview "Run" threw in the actions catalog and fell back to a Terminal tab toast "Run in terminal: node -e ..." (no action run). That is the documented fallback in `projectDetail.svelte.ts`, not part of this issue; with `npm run dev` it starts a real action run.

#### What I ran
1. Overview > Start > Run, wait 6s, then Stop on the row (confirm dialog), read Overview.
2. Actions tab > Catalog > "Dev Server" Run, wait 6s, top-bar red square Stop (confirm dialog), read History + Run details.
3. Actions tab > Catalog > "CI: Install > Test > Build" Run (test step is the endless one), Stop during Test, read the step tree.
4. `/pipeline-runs`: list, status filter options, Stopped / Cancelled / Failed filters, open a run (side panel and the full `/pipeline-runs/<id>` page).

#### What I saw
- Confirm exists before every stop, so the issue title's "with no confirmation" does not hold in this build: row Stop asks "Stop Start? This ends the running Start command. [Cancel] [Stop]"; top-bar Stop asks "Stop npm run dev in QA portal? This ends npm run dev in QA portal. It cannot be resumed." No further confirm is needed; the Expected section does not ask for one.
- After confirming: toast "Run stopped / npm run dev" (feedback present).
- Overview, Start row after the stop: "Last run: stopped, 23s - View output" under the command (Expected: "Last run: stopped, 1m 1s" style). Row Run button is back.
- Action Runs list: grey badge "stopped" with a stop-square icon (not the yellow "cancelled" with the prohibited sign). Run details panel: "stopped" badge + same icon. Full run page `/pipeline-runs/<id>`: "stopped".
- Project Actions > History: "stopped npm run dev 16/12/2026, 2:11:29 Duration: 23s".
- Filter options on `/pipeline-runs`: All statuses / Running / Success / Failed / Stopped / Cancelled. Stopped = 4 runs (mine plus three earlier `qa-stopper` stopped runs). Cancelled = 0 runs, Failed = 0 runs.
- Workflow stopped during Test: details tree "Install Dependencies success - Test stopped - Build skipped (clipped at the panel edge, scrolls)". Running state read "Install Dependencies success, Test running, Build pending".
- While running, the compact bar in the top bar reads "npm run dev ---- QA portal [red stop square]": no "1/1", no "No estimate yet".
- Console: none from these screens.

Screenshots (`D:\projects\portal-desktop\.claude\qa\shots\`): `QA-298-after-overview-after-stop.png`, `QA-298-after-action-runs-list.png`, `QA-298-after-run-detail-stopped.png`, `QA-298-after-topbar-stop-confirm.png`, `QA-298-after-catalog-run-in-progress.png`, `QA-298-after-workflow-stopped.png`, `QA-298-after-run-page-stopped.png`.

#### Not tested
- A cancel that carries its own reason (stays "cancelled" with the Ban icon): I could not produce one, so the Cancelled filter was only seen empty.
- The right-click run menu (QA-298 Actual bullet 5, "no visible menu button"): the list header still says "Every action run across your projects. Right-click a run to stop, re-run or open it in a terminal." That was not in the coder's fix list.

#### Note
- With the run details panel open at 1280px the page subtitle on `/pipeline-runs` is cut ("Every action run across your projects. Right-click a r..."), no title/tooltip. Not filed.
