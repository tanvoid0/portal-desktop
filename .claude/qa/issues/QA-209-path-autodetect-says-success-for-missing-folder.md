---
id: QA-209
title: "New project says \"auto-detected successfully\" for a folder that does not exist"
status: verified
severity: major
kind: ux
area: projects/create
mode: tauri
found: 2026-11-30
---

## Use case

Add my first project by typing or pasting its folder path.

## Steps

1. New Project. Type a path that does not exist, e.g. `C:/QA Nope/folder-that-does-not-exist`, press Tab.
2. Notice the banner. Replace the path with a real project folder, press Tab.

## Expected

The Path field says the folder does not exist. Correcting the path re-reads the folder and replaces anything auto-filled from the wrong one.

## Actual

A large green "Success - Project properties auto-detected successfully!" banner, and Project Name is filled with "Folder That Does Not Exist". Nothing was detected. After correcting the path nothing re-runs: the name from the bad path stays. The banner also pushes the whole form down while you are filling it in.

Principle: feedback must be truthful and sit next to the thing it is about.

## Evidence

`.claude/qa/shots/QA-209-before-success-for-missing-folder.png`, `.claude/qa/shots/QA-209-before-stale-name-after-correcting-path.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: `analyze_project_directory` (portal-core project_service.rs) never checked the folder exists, so a bad path returned an empty analysis and the form (`projectForm.svelte.ts` analyzeProject) said "auto-detected successfully" and named the project from the last segment; per-keystroke analyses could also land out of order.
Fix: the command now fails with "Project path does not exist" / "is not a directory"; the form shows it under the Path field (`pathError`), not as a banner. Only the latest analysis run writes to the form: the run is re-checked after the learned-defaults lookup and before the success notice, and clearing the path cancels a run in flight. A bad path drops the commands/ports the previous path supplied (detected or learned) but keeps name and chips (they cannot be told from the user's own; the next good path replaces detected ones, as in QA-271).
Files: Worktree D:/projects/portal-desktop-qa-newproj (uncommitted). project_service.rs, projectForm.svelte.ts, ProjectForm.svelte.
Checks: cargo check, pnpm check (0 errors / 120 warnings), pnpm lint 0 errors. Not run live.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Path `C:/QA Nope/folder-that-does-not-exist` then Tab: "Project path does not exist" under Path, no success banner, Project Name stays empty. Correcting the path to the fixture re-reads it: name becomes `qa-git-app` and the error goes. Shot: `QA-209-after-missing-folder-error.png`.
