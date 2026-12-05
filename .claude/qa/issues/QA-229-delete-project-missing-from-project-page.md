---
id: QA-229
title: "The project page offers no way to remove the project"
status: verified
severity: minor
kind: ux
area: projects/[id]
mode: tauri
found: 2026-11-30
---

## Use case

I added the wrong folder and want to back out.

## Steps

1. Open the project. Open More. Open Edit.

## Expected

"Remove from Portal" in More (or at the bottom of Edit).

## Actual

More: Open folder, Terminal, Edit, Deploy, Star, Re-detect stack. Edit has Cancel and Update only. Delete is on the Projects list row (right-click; the row also shows a "..." on hover), never on the project's own page. I found it by trying things.

Principle: provide an obvious way back.

## Evidence

`.claude/qa/shots/QA-229-before-more-menu-without-delete.png`

2026-12-04 (end-user run): project page More menu = Open folder, Terminal, Edit, Deploy, Star, Re-detect stack; no remove. Delete does exist, but only on the Projects list row under an unlabelled hover-only "..." (aria-label "Actions for E2e App"), which a user has to discover by hovering. `.claude/qa/shots/sweep-e2e3-project-more-menu.png`, `.claude/qa/shots/sweep-e2e3-projects-row-more-menu.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: delete existed only on the Projects list row (`handleProjectDelete` in `routes/projects/+page.svelte`); the project page had no action for it.

Fix: the project page More menu now ends with a separator and a destructive "Delete project" item. It opens the same confirm as the list (`confirmDeleteProject`, see QA-230), calls `projectService.deleteProject` (which invalidates the list, detail and dashboard queries), toasts "Deleted <name> from Portal" and navigates to `/projects`. While the delete runs the page shows a "Deleting project..." loader so the detail query refetching the removed row cannot flash "Project not found". A failure shows an error toast and keeps you on the page. The list handler now also toasts success and failure (it used to log failures only).

Files (worktree `D:/projects/portal-desktop-qa-nextB`, branch `fix/qa-277-229-230-learning-and-project-delete`, UNCOMMITTED):
- `src/lib/domains/projects/components/ProjectHeaderActions.svelte` (onDelete prop, menu item)
- `src/lib/domains/projects/state/projectDetail.svelte.ts` (`removing`, `handleDelete`)
- `src/routes/projects/[id]/+page.svelte` (wire it, loader)
- `src/routes/projects/+page.svelte` (shared confirm, toasts)
- `src/lib/domains/projects/utils/deleteProject.ts` + `deleteProject.test.ts` (new)

Checks: `pnpm exec vitest run` on `deleteProject.test.ts` + `describe.test.ts`: 2 files, 20 tests passed. `svelte-check` (run against this worktree's own `src` via a temporary tsconfig because `pnpm check` resolves `$lib` through the junctioned node_modules into the integ tree): 4377 files, 0 errors, 0 warnings in the touched files. `pnpm lint`: exit 0, prettier clean, eslint 0 errors (3222 repo-wide warnings, mine are only `prefer-const` on `$props()` like every component), "shadcn UI check passed". Live app NOT run, so the 1024x600 header is unverified; the new item sits inside the existing More dropdown (no new header control), so the header width does not change.

Also covers: QA-230 (same change).

## Verification

2026-12-05, mode tauri (instance 2). Fixtures "QA Delete One" and "QA Delete Two" (folders under the scratchpad each holding `MARKER.txt`). Scripts `QA-229-230-project-page-delete.mjs`, `QA-229-230-list-delete.mjs`.

- Project page More menu (1280x800 and 1024x600): Open folder, Terminal, Edit, Deploy, Star, Re-detect stack, then a separator and "Delete project" in destructive red as the last item; at 1024x600 the menu opens below the More button and nothing is clipped (`QA-229-after-more-menu-delete-project-1024x600.png`).
- Delete project -> confirm; Cancel: still on `/projects/<id>`, project intact. Delete project -> "Delete from Portal": toast "Deleted QA Delete One from Portal / The folder on disk was not touched.", lands on `/projects`, the project is gone from the backend (`get_all_projects`) and the list Total reads 217 (was 218 with the six fixtures; the sidebar badge still said 218 for about 2 s) (`QA-229-after-delete-lands-on-projects.png`). No "Project not found" flash was seen.
- On disk afterwards: the folder and `MARKER.txt` both still exist.
- Second fixture deleted from the Projects list row ("..." menu, aria-label "Actions for QA Delete Two", last item Delete): the same confirm, toast "Deleted QA Delete Two from Portal", marker file still there (`QA-229-after-list-delete-toast.png`).
- Neighbourhood: the sidebar Projects badge lags the list by about 2 s after a delete (217 while the list says 216), then catches up; too small to file.

Result: fixed. Also covers QA-230.
