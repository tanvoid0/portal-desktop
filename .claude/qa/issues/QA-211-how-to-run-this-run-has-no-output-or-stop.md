---
id: QA-211
title: "\"How to run this\" Run gives no output, no URL and no Stop, and forgets the run when you leave the page"
status: verified
severity: major
kind: ux
area: projects/[id] (Overview)
mode: tauri
found: 2026-11-30
---

## Use case

Press Start to run my app, then open it in a browser, then stop it.

## Steps

1. Dev script that prints a "listening on http://localhost:..." line and stays up.
2. Project > Overview > How to run this > Start > Run.
3. Look for the address, the log and a way to stop it.
4. Go to another page and come back, press Run on Start again.

## Expected

The Start row shows running, a Stop button and a way to the live output, and still does after navigating away and back.

## Actual

A spinner on Run and all three Run buttons greyed for as long as the server runs. The printed address is nowhere on this page, the row has no Stop and no link to the run. After leaving and returning the buttons are enabled again, and a second Run starts a second copy of the same server (two `npm run dev` rows overlapping in Action Runs; the top bar showed "+1").

Principle: visibility of system status; the control that starts something should show and stop it.

## Evidence

`.claude/qa/shots/QA-211-before-start-running-no-output.png`, `.claude/qa/shots/QA-211-before-second-copy-plus-one.png`

2026-12-04 (end-user run, main d5b9f70): still reproduces. After Run, top bar reads "npm run dev [bar] 0% . action" for a server that never finishes; Run buttons re-enable after about a second; the bar's "x" has aria-label "Stop npm run dev" but looks like Close (see QA-212); the label opens an empty Quick Run (QA-213). `.claude/qa/shots/QA-275-before-run-bar-0-percent.png`, `.claude/qa/shots/sweep-e2e3-run-came-back.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the Run button awaited the whole run (a dev server never ends) and kept its state in the per-page `projectDetail` object, so leaving the page lost it; nothing on the row read the backend's running runs (`ProjectCommands.svelte` rows, `projectDetail.svelte.ts:327`). Fix: the row now finds its run in `backgroundJobs` (mirrors `get_running_runs`, survives navigation) by command + working directory, shows Running, a "View output" button (opens /pipeline-runs/<id>, live output) and a destructive Stop (confirmAction), and disables Run for that row so a second copy cannot start. Review follow-up: the row matches the run on the catalog action's command (actions.forProject(project).list(), ids dev/build/test) as well as the saved command, since the run title is the catalog command (e.g. `pnpm dev`); path compare is case-insensitive on Windows only; a Stop is no longer reported as "Start failed" (projectDetail.svelte.ts); stopRun has a `confirmed` option so tray/row confirm once, and cancel() now awaits the stop. Not done: the printed address is not extracted onto the row; it is in the run's output page. Not proven in the live app (no app run in this pass).
Files: src/lib/domains/projects/components/ProjectCommands.svelte, src/lib/domains/shared/jobs/backgroundJobs.svelte.ts.
Checks: pnpm check (0 errors, 120 warnings), pnpm lint.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Run on Start: the row shows Running, View output and Stop (red) with Run disabled. Left to /projects and came back: still Running, Run disabled, no second copy. Row Stop: exactly one confirm ("Stop Start? This ends the running Start command."); after Confirm Running is gone, Run is enabled, the top-bar entry is gone and no `qa dev up` node process is left. Shots: `QA-211-after-running-row.png`, `QA-211-after-returned-still-running.png`, `QA-211-after-row-stop-confirm.png`, `QA-211-after-stopped.png`. Known gap, not a failure: the printed URL shows only on the run's output page, not on the row.
