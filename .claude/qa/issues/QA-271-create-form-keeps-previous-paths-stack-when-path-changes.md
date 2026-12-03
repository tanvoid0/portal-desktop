---
id: QA-271
title: Create form keeps the previous path's framework/package manager/name when the path is changed, so learned defaults come from the wrong stack
status: verified
severity: major
kind: bug
area: projects/create (projectForm.svelte.ts analyzeProject)
mode: tauri
found: 2026-12-03
---

## Use case
Owner starts a new project, picks (or re-picks) a directory. Detection and the learned prefill should describe the directory now in the field.

## Steps
1. Open `/projects/create`, wait ~3 s, set path to an Express + pnpm directory with learned commands (prefill fills build/start/dev port).
2. Change the path to a different directory: `package.json` with `scripts.build/start` and no lockfile (analysis returns npm, no framework).

## Expected
Framework, package manager (and name) follow the new directory, or are at least cleared when they came from auto-detection; the learned lookup uses the new stack's context.

## Actual
Chips stay **Express / pnpm / JavaScript**, name stays "Qa Proj E2" (from path 1), while the commands show the disk values of path 2 (`npm run build`, `npm run start`) and dev port 8080 is re-borrowed. Form now says pnpm but shows npm commands. Because the learned context is built from the stale chips (`selectedNames()` in `applyLearnedDefaults`), prefill and the pattern recorded on submit (`recordSetup`) both use the wrong `fw_<x>_pm_<y>` context: learned data gets polluted. Cause: `analyzeProject` only fills framework/pm/language when the list is empty (`frameworkValueStrings.length === 0` etc.) and cannot tell detected chips from user-picked ones.

## Evidence
`.claude/qa/shots/QA-271-before-stale-stack-after-path-change.png`. API: `analyze_project_directory` for the second dir returns `package_managers:["npm"]`.

## Repro
`CDP_PORT=9223 node .claude/qa/scripts/QA-271-pathchange.mjs <scratch-dir> QA-proj-E2 QA-proj-P` (needs dirs; E2 = package.json with express + empty pnpm-lock.yaml, P = package.json with scripts, no lock).

## Fix
Root cause: analyzeProject only filled chips/name when empty and could not tell detected chips from user-picked ones, so a path change kept the old stack and the learned context (selectedNames) was built from it. Now `detectedChips`/`detectedName` track provenance; each analyze replaces the previously detected chips (and auto-set name) with the new directory's and keeps user-picked ones; Sync replaces all. Learned lookup and recordSetup therefore use the current directory's stack.
Files: src/lib/domains/projects/state/projectForm.svelte.ts.
Checks: pnpm check (0 errors, 120 warnings baseline), pnpm lint. Not re-run against the live app by me.

Review follow-up: path-change refresh now only drops learned fields still showing the borrowed value (isLearned), so typed commands survive. On the edit form (projectId set) saved chips are left alone instead of appended to. Provenance is a value-set diff (documented in a comment): a detected chip the user removed returns on the next detection.

## Verification
2026-12-03, mode tauri (CDP 9223, daemon 18421). Reran `QA-271-pathchange.mjs` (Express/pnpm dir then npm dir): chips go to npm + JavaScript, name follows (Qa Proj P), borrowed dev port 8080 dropped, commands are the disk's. After shot: `.claude/qa/shots/QA-271-after-stack-follows-path.png`. Extra cases: (a) edit form (project 276, repoint to another dir): chips stay React/pnpm/JavaScript, nothing appended (`QA-271-edit.mjs`). (b) a typed build command survives a path change to another same-stack dir while start/port are re-looked-up (`QA-271-typed-survives.mjs`). Result: fixed.
