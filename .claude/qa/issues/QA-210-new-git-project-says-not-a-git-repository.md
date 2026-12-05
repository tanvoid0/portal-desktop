---
id: QA-210
title: "A newly added git project says \"This folder is not a git repository\" until Re-detect"
status: verified
severity: major
kind: bug
area: projects/[id]
mode: tauri
found: 2026-11-30
---

## Use case

Add an existing git project and look around its page.

## Steps

1. Make a folder with `package.json`, `package-lock.json`, `git init` and one commit.
2. New Project, type the path, Tab (npm and JavaScript are detected), Create Project.
3. Open the project.

## Expected

Details shows the branch and clean state.

## Actual

Git card: "This folder is not a git repository - or the details are out of date." with Re-detect. Re-detect then shows "On branch master, Clean". A second fixture without a lockfile (added after first typing a bad path) also showed "Stack not detected yet" until Re-detect. A first-time user would believe Portal cannot see their repo. QA-131 is about folders that change after creation; here nothing changed.

Principle: first impressions of state must be right, or the app is not trusted.

## Evidence

`.claude/qa/shots/QA-210-before-not-a-git-repository.png`

2026-12-04 (end-user run, main d5b9f70, instance 3): still reproduces on a fixture with one commit made by `git init` + `git commit --allow-empty`; project page Git card says "This folder is not a git repository - or the details are out of date". `.claude/qa/shots/sweep-e2e3-project-page.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: `ProjectService::create_project` inserted the row with all git fields empty, so the Git card read "not a git repository" until Re-detect ran refresh_project_metadata.
Fix: create_project now reads git after the insert (off the async thread, via spawn_blocking) and stores origin URL, branch (detached HEAD stored as none), commit, uncommitted flag and last commit date; `get_git_info` now really returns repository and last_commit (before it always returned None, which also fills them on Re-detect). The stack is left as submitted. A failed git save is logged (log_warn, Projects) and the Git card still shows its Re-detect fallback. The GitHub link path now calls the new `insert_project` (insert only) because it refreshes metadata straight after, so git is read and saved once there, not twice. The "stack not detected" half is covered by the QA-209 changes.
Files: Worktree D:/projects/portal-desktop-qa-newproj (uncommitted). project_service.rs, github/service.rs.
Checks: cargo check clean. Needs the live app to prove.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Fixture `QA git app` (package.json, lockfile, git init, one commit). Project page right after create: Git card "On branch master", "Clean", "Not backed up to a remote yet."; 0 Re-detect buttons. RPC shows git_branch `master` stored. Shot: `QA-210-after-git-card-3.png` (the unnumbered and -2 files are stale frames from before the redirect).
