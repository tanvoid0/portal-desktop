---
id: QA-230
title: "Delete project confirm does not say whether my files are deleted"
status: verified
severity: minor
kind: copy
area: projects
mode: tauri
found: 2026-11-30
---

## Use case

Remove a project from the list without losing code.

## Steps

1. Projects list, right-click a project, Delete.

## Expected

"Remove X from Portal? Files in <folder> are not touched." (Task-run delete already explains its consequence.)

## Actual

Only "Delete project - Are you sure you want to delete \"QA Notes\"?". A developer cannot tell whether this deletes the folder, and would hesitate. (Checked afterwards: the files were left on disk.)

Principle: destructive confirms state scope.

## Evidence

`.claude/qa/shots/QA-230-before-delete-project-no-scope.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the confirm only asked "Are you sure you want to delete <name>?" and never said what is removed. Verified in Rust first: `delete_project` -> `ProjectService::delete_project` -> `ProjectRepository::delete` only deletes the project's `project_modules` rows and the `projects` row (other tables that reference it cascade on delete in the DB); it makes no filesystem call, so the folder is untouched. It also refuses while the project is mid-move (`move_lock::ensure_unlocked`), which now surfaces as an error toast.

Fix: one shared confirm for the Projects list and the project page (QA-229): title "Delete project", button "Delete from Portal", message `This removes "<name>" from Portal only. Your files are not deleted: the project folder stays on disk, and you can add the project again later.` The folder path is deliberately not in the text, because the shared confirm dialog cannot wrap a long unbroken path (it lives under `components/ui/`, which must not be edited).

Files (worktree `D:/projects/portal-desktop-qa-nextB`, UNCOMMITTED): `src/lib/domains/projects/utils/deleteProject.ts` (wording + `confirmDeleteProject`), `deleteProject.test.ts`, `src/routes/projects/+page.svelte`, `src/lib/domains/projects/state/projectDetail.svelte.ts`.

Checks: same as QA-229 (vitest 20/20, svelte-check 0 errors, `pnpm lint` exit 0 with "shadcn UI check passed"). Live app not run, so the dialog text is unseen on screen. Not changed: `UnavailableProjects.svelte` keeps its own "Removes the project from Portal. Nothing on disk is touched." confirm, which already says the same thing.

## Verification

2026-12-05, mode tauri (instance 2). The confirm on both entry points (project page More > Delete project, and the Projects list row menu) reads exactly: title "Delete project", message `This removes "QA Delete One" from Portal only. Your files are not deleted: the project folder stays on disk, and you can add the project again later.`, buttons "Cancel" and a red "Delete from Portal". After confirming, the toast adds "The folder on disk was not touched." and the fixture folder and its `MARKER.txt` were still on disk (checked with `existsSync`). Shots `.claude/qa/shots/QA-230-after-delete-confirm-says-files-not-deleted.png`, `.claude/qa/shots/QA-230-after-list-delete-confirm.png`. Details with QA-229.

Result: fixed.
