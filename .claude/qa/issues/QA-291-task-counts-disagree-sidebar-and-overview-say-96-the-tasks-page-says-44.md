---
id: QA-291
title: Task counts disagree: sidebar badge and Overview say 96 tasks (49 completed, 51%), the Tasks page says 44
status: fixed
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

Real cause: a definition difference, not a counting bug. The backend `get_main_task_stats` counted every parentless task including archived ones (96); the Tasks page archives cancelled tasks and tasks completed more than 7 days ago (frontend `isArchived`) and shows the rest (44, with 52 archived).

Change (commit 7409caa0): `MainTaskStats.archived` is counted in SQL with the same rule; `dashboard/utils/taskCounts.ts` (`openTaskCount = total - archived`); the sidebar badge shows the open count with the tooltip "44 open tasks (52 more in Archive)" ("1 open task" in the singular; `NavItem.badgeTitle`); the Overview strip reads Open / Archived / Completed / Completion (all-time).
Files: `task_repository.rs` (+ test), `task_service.rs`, `taskCounts.ts` (+ test), `dashboardService.ts`, `main-nav.ts`, `nav-types.ts`, `nav-section-list.svelte`, `src/routes/+page.svelte`.
No Portal MCP impact (additive field).
Owner call raised: which number the sidebar badge shows, open or all tasks (a one-line flip in `main-nav.ts`).
Gates before commit 7409caa0: prettier, eslint, check-shadcn-ui and vitest on its paths, whole-tree `pnpm check` 0 errors / 0 warnings, `cargo test domains::tasks::` 7 passed, clippy clean; reviewer rounds, their defects fixed. Not yet re-checked in the running app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
