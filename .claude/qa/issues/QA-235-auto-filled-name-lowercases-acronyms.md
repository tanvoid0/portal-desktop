---
id: QA-235
title: "The auto-filled project name turns folder \"QA Notes\" into \"Qa Notes\""
status: verified
severity: polish
kind: copy
area: projects/create
mode: tauri
found: 2026-11-30
---

## Use case

Accept the suggested project name.

## Steps

1. New Project, type the path of a folder named `QA Notes`, Tab.

## Expected

The folder name as written (at least keep existing capitals).

## Actual

Project Name is "Qa Notes". "API", "AI" and "UI" folders would be mangled the same way.

Principle: do not rewrite what the user wrote.

## Evidence

`.claude/qa/shots/QA-235-before-acronym-lowercased.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

The title-casing that lowercased acronyms was already removed by `c1f36fe6` (QA-279). Commit `fa4789d8` adds three `analysis_name` unit tests in `project_service.rs`, so names like `API` and `UI` keep the folder as written.

Checks (whole batch): `pnpm check` 0 errors and 0 warnings; `pnpm lint` passed; `cargo clippy --all-targets -- -D warnings` clean in `portal-core`.

## Verification

2026-12-15, browser UI on `localhost:1420` against the dev daemon on 18421 (not the real window), by `qa-tester` in the batch-3 session. That session could not edit `.claude/` (a hook refuses it), so the lead wrote this section from its report; the tester notes themselves were not re-read.

- Verified: the suggested names for folders `QA Notes`, `API` and `UI` keep their case.
- Evidence: `QA-235-after-name-QA-Notes.png`, `QA-235-after-name-API.png`, `QA-235-after-name-UI.png`.
