---
id: QA-279
title: "New project: path hint is /path/to/your/project on Windows and the name is the folder title-cased, not the package name"
status: verified
severity: polish
kind: copy
area: projects/create
mode: tauri
found: 2026-12-04
---

## Use case

Type or paste a project path on Windows.

## Steps

1. New Project; read the Project Path field; type `C:/.../e2e-app` (package.json name `e2e-app`).

## Expected

A Windows-looking hint (`C:\projects\my-app`) and a name taken from package.json (`e2e-app`) or the folder as-is.

## Actual

Hint is `/path/to/your/project`; help text "Select the directory where your project will be located" suggests a new folder is created, but the app only registers an existing one. Name auto-fills "E2e App" (title-cased from the folder) while the name placeholder is "My Awesome Project".

Principle: copy should match the user's platform and what the action really does.

## Evidence

`.claude/qa/shots/sweep-e2e3-projects-create.png`, `.claude/qa/shots/sweep-e2e3-create-after-path.png`.

## Repro

manual - steps above.

## Fix

Root cause: hard-coded unix placeholder and "directory where your project will be located" copy; analysis title-cased the folder name.
Fix: Windows placeholder (C:\projects\my-app) by platform, help text says an existing folder is added and nothing is created, name placeholder explains where it comes from, and the analysis name is the package.json name else the folder name as-is (`analysis_name` in project_service.rs; the unused title-case helper and its regex import removed).
Files: Worktree D:/projects/portal-desktop-qa-newproj (uncommitted). project_service.rs, ProjectForm.svelte.
Checks: cargo check, pnpm check, pnpm lint.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Path placeholder `C:\projects\my-app`; name placeholder "Filled from package.json or the folder name"; the analysed name is the package.json name (`qa-git-app`, `qa-plain-app`), not title-cased. Not tested: a folder with no package.json (name as-is).
