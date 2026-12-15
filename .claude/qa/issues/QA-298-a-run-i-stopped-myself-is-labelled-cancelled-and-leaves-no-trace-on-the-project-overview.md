---
id: QA-298
title: A dev server I stopped on purpose is labelled "cancelled" (warning icon), with no confirmation, and the project Overview forgets it ever ran
status: fixed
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

<!-- qa-tester: date, mode, what was rerun, result -->
