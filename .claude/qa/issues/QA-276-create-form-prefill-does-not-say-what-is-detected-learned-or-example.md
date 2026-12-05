---
id: QA-276
title: "New project form: Build/Start look filled in, Test/Output/Ports look like examples, and nothing says which is detected, learned or a placeholder"
status: verified
severity: major
kind: ux
area: projects/create
mode: tauri
found: 2026-12-04
---

## Use case

Add an existing folder as a project and decide which of the suggested commands and ports to keep.

## Steps

1. New Project, type the path of a folder with a package.json (scripts dev, build) and press Tab.
2. Scroll to "Commands & Ports".

## Expected

Anything the app filled in is marked (for example "Suggested from your other npm projects") with an obvious way to clear or reject it; examples are clearly examples.

## Actual

- Build Command "npm run build" and Start Command "npm run dev" appear in full-contrast text; Test Command "npm test", Output Directory "dist", Dev Port "5173" and Prod Port "3000" appear in the same grey as an empty field's hint. A user cannot tell whether 5173 will be saved. (My script prints port 5199, so a grey 5173 is also wrong if it is used.)
- No label anywhere says these came from detection, from "learning", or are just examples. The word "learned" never appears on the form, so the Learning settings page (which says the app learns commands) is not connected to what the user sees.
- There is no accept/reject control; the only way to reject is to select the text and delete it.
- Package manager and language chips (npm, JavaScript) also appear with no hint that they were detected, and no Framework was found for a plain node app, with no message either.

Principle: honest, legible provenance for automated suggestions; do not make the user guess what will be saved.

## Evidence

`.claude/qa/shots/QA-276-before-create-commands.png` (copy of sweep-e2e3-create-commands), `.claude/qa/shots/sweep-e2e3-create-after-path.png`.

## Repro

manual - steps above.

## Fix

Root cause: the form gave no provenance for what it prefilled: only three fields had a "from a past project" hint, Test/Output/Prod port had none, detected values had none, and example placeholders look like values.
Fix: every command/port field now says either "Detected from the project folder" or "Suggested from your past projects with this stack" while it still holds that value, with a Clear button to reject it (`isDetected`/`clearField` in projectForm.svelte.ts; hint snippet in ProjectForm.svelte). The card says "Only text in full colour is saved. Grey text is an example." The chips card says they were detected, or that nothing was detected.
Files: Worktree D:/projects/portal-desktop-qa-newproj (uncommitted). projectForm.svelte.ts, ProjectForm.svelte.
Checks: pnpm check, pnpm lint. Needs the live app to see.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

After a valid path: "Detected from the project folder" hints on Start and on the commands card ("remove any that are wrong"), card line "Only text in full colour is saved. Grey text is an example and is ignored." Clear removed Build (field empty, grey example `npm run build` back, hint gone, Start untouched). The saved project shows Build "Not set". Shots: `QA-276-after-detected-hints.png`, `QA-276-after-clear-one.png`, `QA-278-after-create.png`.
