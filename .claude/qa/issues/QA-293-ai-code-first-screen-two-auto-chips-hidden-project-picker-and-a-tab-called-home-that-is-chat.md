---
id: QA-293
title: AI > Code first screen: two chips both say "Auto", the project picker is tiny at the top right, and the AI "Home" tab is the chat page
status: fixed
severity: minor
kind: ux
area: ai/coder
mode: tauri
found: 2026-12-04
---

## Use case

Newcomer opens AI > Code and wants to ask the AI to fix a bug in a project.

## Steps

1. Sidebar AI. The page opens as "AI Chat" with tabs "Home | Code".
2. Click Code.

## Expected

The first step is obvious (pick a project), and each control says what it is.

## Actual

- The tab is called "Home" but is the AI chat; the breadcrumb reads "Home > AI > Home", which is also the app's Home. "Chat" would say what it is.
- On Code, the big composer ("Ask the coder...") is enabled with no project chosen. The thing that decides where the agent works, "Select a project...", is a small monospace dropdown in the top-right corner. A newcomer types first and discovers the problem later.
- Under the composer are two chips that both read "Auto" (a green one with a bolt and a blue one with a dot). The first has a tooltip ("Run allowed actions automatically"), the second has none and neither says what it controls (mode? model?). The footer hint "(branch icon) - This PC" is cryptic.
- A second tab strip "Portal | Claude Code | Codex | Cursor | Overview" sits on the same line as "Home | Code" with no separation or label, so it reads as one navigation bar of seven peers.
- The left list shows many folders, every one with an orange star, so the star carries no meaning.
- Two selects in the header read "Loading..." (agent platform not available on this instance; there is no "not running, start it" message).

Principle: affordance and clear first step; same label on two controls is a trap.

## Evidence

`.claude/qa/shots/QA-293-before-code-first-screen.png`, `.claude/qa/shots/sweep-ai-landing.png`.

## Repro

Manual, steps above. Did not send a prompt (would start an agent). Overlaps QA-133/QA-134 only in area, not in cause.

## Fix

Commit d68b4379. The AI tab "Home" is now "Chat" (id, label and icon `message-square` in `src/lib/config/ai-tabs.ts`, comment in `src/routes/ai/+layout.svelte`). On Code, the project picker gets primary emphasis, a first-step line and the composer is held until a project is chosen (`CoderPanel`, `CoderComposer`, `CoderProjectSelector`, `CoderSessionHeader`, `coderPanel.svelte.ts`). The two chips that both read "Auto" now read "Mode" and "Permissions", with matching titles and aria-labels (`CoderAgentModeSelector`, `CoderPermissionModeSelector`).

Residuals for the tester to judge against Expected: the second tab strip (Portal | Claude Code | Codex | Cursor | Overview) is still unlabelled and on the same line; the orange stars on the folder list are untouched; the picker is still `w-44 sm:w-64` at the top right (it only gained the border and the line above it); the two "Loading..." selects with the agent platform down were not looked at.

Checks 2026-12-15: svelte-check 0 errors 0 warnings, eslint and prettier clean, full pnpm lint exit 0, vitest 149 files / 1380 tests pass (2 unhandled errors from terminalStore.test.ts, a teardown race in wide runs only, in no changed file). A reviewer read the diff; its findings were fixed. Not yet tried in the running app.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
