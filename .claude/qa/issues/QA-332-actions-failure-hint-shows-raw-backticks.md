---
id: QA-332
title: "Actions failure hint shows raw backticks and splits `--lockfile` across two lines"
status: fixed
severity: polish
kind: copy
area: projects/actions
mode: tauri
found: 2026-12-07
---

## Use case

Read the hint on a failed action and copy the command it suggests.

## Steps

1. Run an action that hits pnpm's lockfile policy.

## Expected

Commands and file names styled as code, flags unbroken.

## Actual

Literal backticks around `pnpm clean --lockfile`, `pnpm install` and `.portal/pipeline.yml`; in the hard-coded variant at 1280 px the line breaks inside the flag ("pnpm clean -" / "-lockfile").

## Evidence

`.claude/qa/shots/QA-129-after-hardcoded-card-in-view.png`

Likely place: hint strings in `src/lib/domains/actions/failure.ts`, shown as plain `description` in `DoctorFailureCard.svelte`.

## Repro

manual - steps above

## Fix

Root cause: the hints in failure.ts are plain strings with markdown backticks, and the card passed them as plain description text; the flag broke at its hyphen.
Fix: `hintParts` splits a hint at its backticks and DoctorFailureCard renders those parts as `<code>` with `whitespace-nowrap` (so `pnpm clean --lockfile` stays on one line). The hint strings themselves are unchanged (the doctor's prompt reuses them).
Files: src/lib/domains/actions/failure.ts (`hintParts`, tested), src/lib/domains/actions/components/DoctorFailureCard.svelte. Fixed together with QA-215 (same card).
Checks: prettier --check, eslint --max-warnings 0 and check-shadcn-ui on the touched files; `pnpm check` 0 errors / 0 warnings; vitest src/lib/domains/actions green (new tests in failure.test.ts, runOutput.test.ts); cargo test execution_service:: (24 passed) and cargo clippy --all-targets -D warnings for portal-core, run on a scratch copy with database_explorer/mongo.rs at HEAD (another session's uncommitted mongo.rs does not compile right now). Not run live: no dev instance was allowed, so the tester should re-check in the app.

## Verification

<!-- qa-tester -->
