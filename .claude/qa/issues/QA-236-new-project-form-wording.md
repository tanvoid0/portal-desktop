---
id: QA-236
title: "New project form: an unexplained \"Sync\" button, and help text that sounds like it creates a folder"
status: verified
severity: polish
kind: copy
area: projects/create
mode: tauri
found: 2026-11-30
---

## Use case

Add an existing project.

## Steps

1. New Project.

## Expected

"Re-detect" (the word the project page uses for the same job) and "Choose your existing project folder".

## Actual

A greyed "Sync" button at the top of Basic Information, next to a sidebar item also called Sync that pushes git repos. The help text "Select the directory where your project will be located" suggests Portal will create something there.

Principle: one word per action; describe what actually happens.

## Evidence

`.claude/qa/shots/QA-236-before-sync-button-and-help-text.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

`ProjectForm.svelte` (commit `fa4789d8`): the button now reads `Re-detect` and the help text no longer suggests that a folder is created.

Checks (whole batch): `pnpm check` 0 errors and 0 warnings; `pnpm lint` passed; `cargo clippy --all-targets -- -D warnings` clean in `portal-core`.

## Verification

2026-12-15, browser UI on `localhost:1420` against the dev daemon on 18421 (not the real window), by `qa-tester` in the batch-3 session. That session could not edit `.claude/` (a hook refuses it), so the lead wrote this section from its report; the tester notes themselves were not re-read.

- Verified: the button reads 'Re-detect' and the help text no longer talks about creating a folder, at normal and narrow width.
- Not seen: the new tooltip text did not open under automated hover. Worth one hover in a real window.
- Evidence: `QA-236-after-redetect-button-and-help-text.png`, `QA-236-after-redetect-narrow.png`, `QA-236-after-redetect-tooltip.png`.
