---
id: QA-278
title: "Create Project gives no confirmation and lands on the full project list, where the new project is not shown"
status: verified
severity: minor
kind: ux
area: projects/create
mode: tauri
found: 2026-12-04
---

## Use case

Press Create Project and know it worked, then go to the new project.

## Steps

1. Fill the New Project form (path, name auto-filled), press Create Project.

## Expected

A confirmation ("E2e App added") with an Open action, or landing on the new project's page.

## Actual

The form vanishes and "Loading projects..." appears, then the list of 213 projects with the Total counter incremented. No toast, and the new project is not visible: it sorts under "never" active, far below the Starred group. A first-time user has to search to confirm it exists. In the list the row is titled "364007552784/scratchpad/ E2e App" (parent folder in grey run into the name), which reads like a glitch.

Principle: feedback after every action; show the result of the action in place.

## Evidence

`.claude/qa/shots/QA-278-before-after-create.png` (copy of sweep-e2e3-project-after-create), `.claude/qa/shots/sweep-e2e3-create-submitting.png`, `.claude/qa/shots/sweep-e2e3-projects-search-new.png`.

## Repro

manual - steps above.

## Fix

Root cause: the create page ignored the created project and always did goto('/projects').
Fix: success toast "<name> added" and navigation to /projects/<id>.
Files: Worktree D:/projects/portal-desktop-qa-newproj (uncommitted). src/routes/projects/create/+page.svelte. Not changed: the list row title that runs the parent folder into the name (not on this form).
Checks: pnpm check, pnpm lint.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Create Project shows toast "QA Git App added" and redirects to /projects/<id> (within 400 ms on two further runs). One run stayed on /projects/create for 2.5 s with the toast showing; the project existed and was reachable by URL. Not reproduced on 2 reruns. Shots: `QA-278-after-redirect-project-page.png`, `QA-278-after-redirect-third.png`.
