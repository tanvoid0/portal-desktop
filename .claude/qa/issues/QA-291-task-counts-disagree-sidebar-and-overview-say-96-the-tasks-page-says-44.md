---
id: QA-291
title: Task counts disagree: sidebar badge and Overview say 96 tasks (49 completed, 51%), the Tasks page says 44
status: fixing
severity: minor
kind: ux
area: dashboard/tasks
mode: tauri
found: 2026-12-04
---

## Use case

Check how much work is open.

## Steps

1. Open Overview: stats strip "Tasks 96, Completed 49, Completion 51%"; the Tasks card says Total 96. The sidebar Tasks badge also says 96.
2. Click Tasks. The left rail says "All projects 44" and "Archive 52". The board shows 37 To Do, 6 In Progress and 1 Completed.

## Expected

The same number everywhere, or the difference named: "44 open + 52 archived".

## Actual

The sidebar badge and Overview count archived tasks (96 = 44 + 52), the Tasks page does not, and nothing on Overview or the badge says "includes archived". "Completion 51%" is therefore mostly old archived work, not a measure of the board in front of the user. The board's "48 older in Archive" line (Completed column) is the only hint, and it is on another page.

Principle: consistency; a count that changes meaning between screens reads as a bug.

## Evidence

`.claude/qa/shots/QA-291-before-task-counts-disagree.png` (Tasks page: All projects 43/44 vs sidebar badge 95/96), `.claude/qa/shots/sweep-home-loaded.png` (Overview 95 / 48).

## Repro

Manual, steps above.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
