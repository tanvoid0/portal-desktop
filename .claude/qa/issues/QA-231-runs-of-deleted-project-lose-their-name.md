---
id: QA-231
title: "After a project is deleted its Action Runs stay, with nothing saying which project they were"
status: verified
severity: minor
kind: ux
area: pipeline-runs
mode: tauri
found: 2026-11-30
---

## Use case

Look through run history later.

## Steps

1. Run some actions, delete the project, open Action Runs.

## Expected

Rows keep the project or folder name, marked as removed, or are removed with the project.

## Actual

Rows that read "QA Shop npm run test" now read just "npm run test", in a list described as "Every action run across your projects". With two removed projects they would be indistinguishable.

Principle: history keeps its identity.

## Evidence

`.claude/qa/shots/QA-231-before-run-with-project-name.png`, `.claude/qa/shots/QA-231-before-runs-without-project-name.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: an action run stores only its working directory (no project id), and the page names the project by matching that folder against the registered projects. Once the project is deleted nothing matches, so the project label vanished.
Fix: the runs page falls back to the folder's own name (last path segment) for such a row, shown muted with a "removed" badge, so two deleted projects stay distinguishable and history keeps its identity. It is only used after the projects list has loaded and not when the folder lies inside a project that still exists (a module), so nothing is marked removed by mistake. The search box matches the folder name too, and the row menu offers no "Open project" for a removed one. `ActionRunList` got an optional `projectRemoved` prop; the project's own History does not pass it.
Files: `src/routes/pipeline-runs/+page.svelte`, `src/lib/domains/actions/components/ActionRunList.svelte`.
Checks: eslint --max-warnings 0 and prettier --check, `pnpm check` (0 errors, 0 warnings). Not seen in the running app. A run started from a folder that was never a project would also read "removed" (the badge's tooltip says the project was removed); say if you would rather word it "not a project".

## Verification

2026-12-15. Mode: browser UI on http://localhost:1420 backed by the real DEV daemon :18421 (`pnpm dev:web`, no window, no CDP). Fixtures: throwaway "QA Verify ..." projects under the session scratchpad, all removed afterwards.

Ran two projects ("QA Verify Gone One/Two"), one "npm run test" each, deleted both from the Projects list (folders stay), then `node .claude/qa/scripts/QA-231-delete-fixtures.mjs` / `QA-231-verify.mjs` / `QA-231-module-and-badge.mjs`.

Result: fixed. Action Runs shows "qa-verify-gone-two" and "qa-verify-gone-one" in muted text with a "removed" badge, so two removed projects are distinguishable; older runs from earlier QA fixtures (qa-201-...) got the same treatment. Searching "gone-two" finds that one run. The row menu of a removed run has no "Open project"; a live project's row still has it and still shows the project name in normal weight. Light and dark both fine. The explanation text is a native `title` on the folder name (not the badge), so it cannot be screenshotted.

Seen, not filed (code comment says deliberate): a run whose folder is a sub-folder of a live project (`cwd: sub` action) shows neither a project name nor "removed". Not a regression, but a global run list cannot tell which project it belongs to; say if you want that filed.

After: `.claude/qa/shots/QA-231-after-removed-runs-keep-folder-name.png`, `QA-231-after-removed-runs-really-dark.png`, `QA-231-after-removed-badge-tooltip.png`, `QA-231-after-module-run-not-marked-removed.png`. (`QA-231-after-removed-runs-dark.png` is mislabelled, light theme.)
