---
id: QA-332
title: "Actions failure hint shows raw backticks and splits `--lockfile` across two lines"
status: open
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

<!-- coder -->

## Verification

<!-- qa-tester -->
