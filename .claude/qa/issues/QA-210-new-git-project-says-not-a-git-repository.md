---
id: QA-210
title: "A newly added git project says \"This folder is not a git repository\" until Re-detect"
status: open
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

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
