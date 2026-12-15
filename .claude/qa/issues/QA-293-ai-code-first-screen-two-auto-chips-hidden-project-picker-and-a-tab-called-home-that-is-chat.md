---
id: QA-293
title: AI > Code first screen: two chips both say "Auto", the project picker is tiny at the top right, and the AI "Home" tab is the chat page
status: verified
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

**Verdict: verified**

Date: 2026-12-16. Mode: browser on http://localhost:1420 (real dev daemon behind vite). Playwright + Edge, 1280x800.

#### What I ran
- `/ai` (redirects to `/ai/chat`): read tabs and breadcrumb.
- Click "Code" (`/ai/coder`) in two states: (a) the dev copy has 0 projects (the state the first-step line is for), (b) with one fixture project `QA portal` present (the picker auto-selects the first project when nothing was remembered: `CoderProjectSelector.resolveDefaultWorkspace`).
- Read the composer chips' text, aria-label and title; tried to type into the composer with no project; opened the picker.
- Scripts: scratchpad t293.mjs, t293b.mjs, t293c.mjs.

#### What I saw
- Chat page: tab strip reads "Chat | Code"; breadcrumb reads "Home > AI > Chat" (top bar), page card title "AI Chat". Old "Home" is gone.
- Code, no project: the picker at the top right reads "Select a project..." and has an accent-colour focus ring/border. Centre of the pane reads "Choose a project to start / Pick one from the list above, or use the folder button to browse for it. The agent works inside that folder." The composer is held: `textarea` is `disabled`, placeholder "Choose a project above to start...", typing "hello" leaves it empty. Right rail says "No project selected."
- Code, project present: composer is enabled ("Ask the coder..."), picker shows "QA portal - C:/Users/...", right rail "Environment: qa-portal + path".
- Chips under the composer: "Permissions Review" (aria-label "Permissions: Review", title "Permissions: Review, Prompt before mutating actions (Ctrl+Shift+P)") and "Mode Auto" (aria-label "Mode: Auto", title "Agent mode: Auto, Decides and adapts per task. Shift+Tab cycles the modes."). The two no longer read the same and each says what it controls.
- Console: three 404s from `/rpc/ai_platform_health` (x2) and `/rpc/get_ai_provider_config`: the agent platform is not on this dev instance.

Screenshots: `D:\projects\portal-desktop\.claude\qa\shots\QA-293-after-ai-chat-landing-2.png`, `QA-293-after-code-first-screen.png` (project auto-picked), `QA-293-after-code-first-screen-2.png` (no project: first-step state), `QA-293-after-code-picker-open-no-projects.png`.

#### Residuals judged against Expected ("first step obvious, each control says what it is")
- Unlabelled second tab strip: not reproducible in this build. The header line now has only "Chat | Code"; provider filters ("All | Claude Code 331 | Gemini Antigravity 1") sit under a "Sessions" heading in the left rail with a "332 sessions in 56 workspaces" line. Not a reason to reopen.
- Orange stars: the Workspaces list shows plain grey folder icons, no stars. Not reproducible.
- Small picker top right: still `w-64` mono text at the top right, but it now has an accent border when empty and the centre pane points at it. It does not justify reopening on its own. Minor wording: copy says "from the list above" while the picker is up and to the right.
- The two "Loading..." selects on the Chat page (Agent Platform / model) still read "Loading..." forever when the platform is down (see new observations).

Verdict: all three Expected points hold. Residuals alone do not justify reopening.

#### New observations (not filed)
- With a remembered or default project (first in the list is picked automatically), nothing in the composer says which project the prompt will run in except the small header picker; the footer label next to the keyboard hints is cut to "qa..." / "No ..." (branch icon + 2-3 characters), so it is cryptic.
- Chat page with the agent platform down: "Agent Platform [Loading...] [Loading...]" with no "not running" message (404 on ai_platform_health), the QA-293 Actual bullet 6 is still true. It is an environment state, not part of Expected.
