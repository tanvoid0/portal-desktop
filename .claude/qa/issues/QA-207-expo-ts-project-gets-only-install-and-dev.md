---
id: QA-207
title: An Expo + TypeScript project gets only Install and Dev - no Typecheck, Lint, Build or CI (rest of QA-128)
status: open
severity: minor
kind: bug
area: projects/actions
mode: tauri
found: 2026-11-30
---

## Use case

Run checks on a fresh Expo app from Actions.

## Steps

1. Folder with `package.json` (`expo` dependency; scripts start/android/ios/web), `app.json`,
   `tsconfig.json`. Create a project on it.
2. Open Actions.

## Expected

Per QA-128: `expo lint`, `expo export`, a Typecheck (`tsc --noEmit`), and a CI workflow that can pass.

## Actual

Only "Install Dependencies" and "Dev Server". Detection says framework "React", language
TypeScript, so `isExpoLike` and `isTypeScript` (`defaults.ts:58-70`) are both false:
`isTypeScript` looks for "typescript" among frameworks, and TypeScript is a language. QA-128's
fix note already flags the Expo half.

## Evidence

`.claude/qa/shots/QA-207-before-expo-only-install-and-dev.png`

## Repro

`node .claude/qa/scripts/QA-128-verify.mjs <projectId>` on such a project.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
