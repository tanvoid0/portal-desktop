---
id: QA-223
title: "\"Review changes with AI after a sync\" was already on and does not say what is sent where"
status: verified
severity: minor
kind: ux
area: projects/sync
mode: tauri
found: 2026-11-30
---

## Use case

Sync my repos without sending code anywhere I did not choose.

## Steps

1. Projects > Sync, Projects tab, first visit in this session.

## Expected

Off until chosen, or a line naming the provider and what it receives.

## Actual

The switch was on though I had never touched it, with no helper text. I would not press Sync without knowing whether my diffs go to a cloud model. Not verified: what the review actually sends, and whether another session had turned it on.

Needs-decision: the default is a product call.

Principle: consent and predictability for outbound data.

## Evidence

`.claude/qa/shots/QA-223-before-ai-review-on.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

**Owner decision (2026-12-04):** off by default, and the helper text names the provider and what is sent. The coder decides how a value the user already saved is kept, and says so in `## Fix`.

## Fix

Root cause: `readAuto()` in `src/lib/domains/projects/state/syncTriage.svelte.ts:45` returned true unless localStorage `portal.syncAll.autoReview` was `'off'`, so an untouched switch was on; the switch (`src/routes/projects/sync/+page.svelte:~199`) had the disclosure only in a hover `title`.

Fix (worktree D:/projects/portal-desktop-qa-aireview, branch fix/qa-223-ai-review-default, uncommitted):
- Default is now off: `readAuto()` is true only when the saved value is `'on'`; storage errors give off.
- Visible helper text under the switch: off by default; when on, changed file names and diffs of repos a sync could not finish (secret-looking files left out, per `sync_resolve.rs`) go to the Agent Platform AI provider set in Settings, AI; nothing is committed until Apply. Provider confirmed from code: `generate_ai_text_with_system` -> `AIService::get_provider_typed`, which always resolves to the AgentPlatform provider; payload is `triagePrompt()` (repo name, branch, recent commit subjects, changed files, diff/new-file previews, answers).
- Saved values: an explicit `'on'` or `'off'` (written by `setAuto` only when the user toggled) is kept as is. Only an unset key, which means the user never chose, becomes off. People who toggled on stay on.
- Files: src/lib/domains/projects/state/syncTriage.svelte.ts, src/routes/projects/sync/+page.svelte.
- Checks: pnpm check 0 errors / 120 warnings (baseline); prettier and eslint clean on both files; full pnpm lint was still running when I wrote this (see report). Live repro not run (instructed not to run the app).
- Other ids: none.

## Verification

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Cleared `portal.syncAll.autoReview`, reloaded /projects/sync, Projects tab: switch off and helper text visible ("Off by default. When on, the changed file names and diffs of repos a sync could not finish (files that look secret left out) go to the Agent Platform AI provider set in Settings, AI. Nothing is committed until you press Apply."). On, reload: still on. Off, reload: still off. No console errors. Shots: `QA-223-after-default-off.png`, `QA-223-after-on.png`.
