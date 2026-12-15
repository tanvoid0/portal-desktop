---
id: QA-219
title: "Adding a second project hides both inside a closed group, with no confirmation"
status: verified
severity: minor
kind: ux
area: projects
mode: tauri
found: 2026-11-30
---

## Use case

Add another project and see it in the list.

## Steps

1. With one project listed, add a second from the same parent folder. Create Project.

## Expected

The new project is visible (group open) and ideally highlighted or toasted.

## Actual

The list shows only a closed row "scratchpad/eu-fixtures 2". The project I had a moment ago and the one I just made are both gone from view, and there is no toast. Only "Total 2" says it worked.

Principle: show the result of the action the user just took.

## Evidence

`.claude/qa/shots/QA-219-before-both-projects-hidden.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: a lone project renders as a headerless row, but the group it grows into is closed by default unless something in it was touched in the last 30 days. A new project has no activity and no last_opened, so both rows vanished behind a closed header. (The create page already toasts and lands on the new project; the loss is on return to the list.)

Fix: groups of 3 rows or fewer (roots plus nested) are open by default (`isSmallGroup`, `SMALL_GROUP_ROWS = 3`). The 30-day rule still decides longer groups, and a choice the user made (open or closed) still wins. Known limit: a group the user explicitly closed earlier stays closed when a project is added to it; a fourth project in a group with no recent activity collapses it again (the 3-row cap is a product number, easy to change).

Files: `src/lib/domains/projects/utils/groupProjects.ts`, `src/lib/domains/projects/utils/groupProjects.test.ts`, `src/routes/projects/+page.svelte`.

Checks: eslint --max-warnings 0 and prettier --check on changed files clean; vitest groupProjects.test.ts 6 passed; `pnpm check` 0 errors 0 warnings. Not rerun in the app (no manual repro script); tester to verify the 1 -> 2 projects steps.

## Verification

2026-12-15, browser mode on the real DEV daemon (:18421 via vite :1420; CDP :9222 down). Script: `node .claude/qa/scripts/QA-219.mjs create <folder>`, `QA-219-groups.mjs`.

Ran the original steps: from an empty dev database created `QA verify alpha`, then `QA verify beta` (same parent folder, through /projects/create) and went back to the list. Both rows are visible under an open "scratchpad/qa-fixtures 2" header (`.claude/qa/shots/QA-219-after-two-projects-visible.png`). A third project keeps the group open (`QA-219-after-three-rows-open.png`). A fourth collapses it behind a closed header (count 4, `QA-219-after-four-rows-collapsed.png`) - the documented cap.

Choices win: opening the 4-row group explicitly stays open after a reload (`QA-219-after-group-explicit-open-reload.png`); after deleting two rows and closing the 2-row group by hand it stays closed after a reload (`QA-219-after-group-explicit-close-two-rows.png`). Adding a project to that explicitly closed group leaves all three hidden (`QA-219-after-add-to-explicitly-closed-group.png`) - the known limit in `## Fix`.

Result: the filed scenario (1 -> 2 projects, never touched the group) is fixed. Residual, not reopened: the same hidden-list experience returns at the fourth project or after a manual close; if that matters, it is a product call (e.g. open a group when a project is added to it). Fixtures deleted (rows removed through the list's Delete, folders untouched).
