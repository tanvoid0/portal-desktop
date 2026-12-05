---
id: QA-292
title: Overview shows counts but never says what Portal does or what to do first; AI, Database, Devices and Docs are not mentioned
status: open
severity: minor
kind: ux
area: dashboard
mode: tauri
found: 2026-12-04
---

## Use case

First launch: "what is this app and where do I start?"

## Steps

1. Open the app on Overview.
2. Read only what is on screen, at 1280x800 and at 1920x1080.

## Expected

A line or two on what Portal is for, one clear first step, and a path to the main areas.

## Actual

- Title "Overview | What's happening with your workspace" and then numbers: a stats strip (Tasks, Completed, Projects, Running services, Completion), the same numbers again in two cards, and again as sidebar badges. Nothing says what Portal is.
- "New Project" (blue) and "New Task" are the only actions, which is a fair first step, but a new user with 0 projects sees "Recent: Devstrail"-style cards and "0" stats with no guidance.
- Only Terminal and Cloud get tiles. AI > Code, Database, Devices, Automation and Documents (the interesting parts) are not mentioned on the page at all; they exist only as sidebar labels.
- "Running services 1" is unexplained (which service? where do I see it?).
- The nav item is "Overview" but the breadcrumb says "Home".
- At 1920x1080 the page fills two thirds with empty space below four cards and the stats strip stretches full width with five numbers crowded at the left.
- First paint is a bare "Loading dashboard..." spinner for several seconds.

Principle: recognition over recall; an empty-ish first screen should orient, not just report.

## Evidence

`.claude/qa/shots/QA-292-before-home-no-orientation.png` (1920x1080), `.claude/qa/shots/sweep-home-loaded.png` (1280x800), `.claude/qa/shots/sweep-home-first-look.png` (spinner).

## Repro

Manual, steps above. Related: UX-001 (greeting and duplicate tiles, already verified).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
