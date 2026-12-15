---
id: QA-292
title: Overview shows counts but never says what Portal does or what to do first; AI, Database, Devices and Docs are not mentioned
status: verified
severity: minor
kind: ux
area: dashboard
mode: tauri
found: 2026-12-04
---

## Use case

First launch: "what is this app and where do I start?"

## Steps

1. Open the app on Overview.
2. Read only what is on screen, at 1280x800 and at 1920x1080.

## Expected

A line or two on what Portal is for, one clear first step, and a path to the main areas.

## Actual

- Title "Overview | What's happening with your workspace" and then numbers: a stats strip (Tasks, Completed, Projects, Running services, Completion), the same numbers again in two cards, and again as sidebar badges. Nothing says what Portal is.
- "New Project" (blue) and "New Task" are the only actions, which is a fair first step, but a new user with 0 projects sees "Recent: Devstrail"-style cards and "0" stats with no guidance.
- Only Terminal and Cloud get tiles. AI > Code, Database, Devices, Automation and Documents (the interesting parts) are not mentioned on the page at all; they exist only as sidebar labels.
- "Running services 1" is unexplained (which service? where do I see it?).
- The nav item is "Overview" but the breadcrumb says "Home".
- At 1920x1080 the page fills two thirds with empty space below four cards and the stats strip stretches full width with five numbers crowded at the left.
- First paint is a bare "Loading dashboard..." spinner for several seconds.

Principle: recognition over recall; an empty-ish first screen should orient, not just report.

## Evidence

`.claude/qa/shots/QA-292-before-home-no-orientation.png` (1920x1080), `.claude/qa/shots/sweep-home-loaded.png` (1280x800), `.claude/qa/shots/sweep-home-first-look.png` (spinner).

## Repro

Manual, steps above. Related: UX-001 (greeting and duplicate tiles, already verified).

## Fix

Root cause: Overview (`src/routes/+page.svelte`) only reported numbers; nothing said what Portal is, what to do first, or
where the other areas are, and "Running services" was unexplained.

Changes (`src/routes/+page.svelte`, new `src/lib/domains/dashboard/utils/overviewAreas.ts` + `overviewAreas.test.ts`):
- A static intro line on what Portal is (renders before the dashboard query returns, so the first paint is no longer a bare
  spinner for the intro).
- A first step that follows the project count: 0 projects -> "add a project"; 1 or more -> links to Projects and Tasks.
- A "Running services" caption that says what is counted (Docker, Ollama, databases ...) and links to SDK Manager > Services.
- An "Areas of Portal" grid of `Button` links: AI Code, Terminal, Database, Automation, Devices, Documents, Cloud, SDK Manager
  (1 / 2 / 4 columns, inside PageContainer; no horizontal scroll at 600, 800, 1280 and 1920 wide).
- Review round: copy "The areas below list the other main sections."; inline links are underlined.

Not done: the breadcrumb still reads "Home" (it is the root crumb on every page); the wide `PageStats` strip is unchanged.
Checks: vitest dashboard 9 passed; `pnpm check` 0 errors 0 warnings. Dev data has 0 projects, so the 1+ projects branch was
only read in code, not seen on screen.

## Verification

Written into this file by the lead from the batch-4 session notes (that session could not edit `.claude/` and could not commit; the lead committed its work).

date: 2026-12-15
mode: browser on http://localhost:1420, page reloaded after the coordinator's copy/underline edit. Not the desktop window.
verdict: VERIFIED

#### Rerun at 600x900, 800x900, 1280x800, 1920x1080, light and dark
- Orientation block ("About Portal"): one paragraph on what Portal is, visible at once, before the dashboard answers (slow-load mock: intro, "Loading dashboard..." spinner and all 8 area links on screen at 1.2 s).
- First step: 0 projects (the real dev data) -> "First step: add a project, a folder on this machine. ..." with link to /projects/create (lands on Create Project). With total_projects mocked to 5 (route interception on get_dashboard_overview) -> "Start from Projects or Tasks. The areas below list the other main sections." with links to /projects and /tasks. The line appears when the overview arrives (after the first paint).
- Running services caption: "Running services are local services Portal finds running, such as Docker, Ollama or a database server. Manage them under SDK Manager > Services." The link goes to /sdk/services, "SDK Services" page.
- Inline links and the caption link have `text-decoration: underline`.
- Areas of Portal: 8 links (AI Code /ai/coder, Terminal /terminal, Database /database, Automation /automation, Devices /devices, Documents /documents, Cloud /cloud, SDK Manager /sdk). Clicked each: AI Code -> Code, Database -> Database Explorer, Automation -> /automation/run Quick Run, Devices, Documents, Cloud -> /cloud/workloads, SDK Manager -> SDK Manager; none is a 404 page.
- Grid columns 1 / 2 / 4 / 4 at 600 / 800 / 1280 / 1920 (cards 568 / 242 / 235 / 387 px), no clipped card text, no horizontal scroll at any width or theme.
- Keyboard: all 8 cards, the caption link and the inline link are reached by Tab, each shows a focus indicator, Enter on a focused card navigates (Documents). Cards are real `<a>` elements.

Shots: QA-292-after-overview-{600x900,800x900,1280x800,1920x1080}-{light,dark}-reloaded.png, QA-292-after-overview-projects-1280x800-light.png, QA-292-after-overview-loading-800x900-dark.png, QA-292-after-areas-grid-keyboard-focus-1280x800.png.

#### Not verified / caveats
- /terminal was not opened: loading it in the dev app may start a shell session. The href is right and `src/routes/terminal/+page.svelte` exists.
- Cloud logs 500s ("No kubeconfig found") and AI Code logs two 404 rpc calls (`ai_platform_health`, `get_ai_provider_config`) in browser mode: environment / pre-existing, not the Overview.

#### Observations (not blocking)
- A failed overview call still shows zeros plus "First step: add a project", because `fetchDashboardOverview` in dashboardService.ts swallows the error and returns EMPTY_OVERVIEW. Pre-existing; the new first-step line now makes that wrong state more convincing. Worth its own issue (no silent failures).
- Remaining from the original issue at 1920: the stats strip is full width with six numbers crowded at the left and the lower third of the window is empty; the nav item says "Overview" while the breadcrumb says "Home". Polish.
