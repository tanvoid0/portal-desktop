---
id: QA-212
title: "The X on the top \"running\" bar stops the process, but looks like \"dismiss\""
status: verified
severity: major
kind: ux
area: shell (running bar)
mode: tauri
found: 2026-11-30
---

## Use case

Get the progress bar out of my way while my dev server keeps running.

## Steps

1. Start a long-running action.
2. Hover the X at the right end of the bar under the title bar, then click it.

## Expected

A labelled Stop control (stop icon plus tooltip), or an X that only hides the bar.

## Actual

A bare X with no visible label or tooltip (its accessible name is "Stop npm run dev"). One click ends the process, no confirm, no undo. With "+1" in the bar it ended the older of two identical runs, with nothing saying which.

Principle: icons must say what they do; destructive actions must not look like closing a banner.

## Evidence

`.claude/qa/shots/QA-212-before-x-without-tooltip.png`, `.claude/qa/shots/QA-212-before-x-stopped-the-run.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: `BackgroundJobsTray.svelte` rendered the cancel as a bare X icon that called `job.cancel()` immediately. Fix: Stop icon (red) with title/aria-label "Stop <title>", and a confirmAction naming the command and project ("Stop <title>?") before it ends the process, so the +1 case says which run.
Files: src/lib/components/layout/BackgroundJobsTray.svelte.
Checks: pnpm check, pnpm lint.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

The top-bar control is a small red stop square, title and aria-label "Stop npm run dev". Click opens one confirm ("Stop npm run dev? This ends npm run dev (action). It cannot be resumed.") with Cancel and Stop; Cancel kept the run alive. Polish left over: the text says "(action)" and does not name the project, filed as QA-282. Shots: `QA-212-after-stop-confirm.png`, `QA-212-after-topbar.png`.
