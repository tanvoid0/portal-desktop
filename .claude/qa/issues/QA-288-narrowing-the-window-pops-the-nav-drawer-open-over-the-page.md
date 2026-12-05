---
id: QA-288
title: "Narrowing the window below 768px opens the navigation drawer by itself and covers the page"
status: open
severity: minor
kind: ux
area: shell (sidebar)
mode: tauri
found: 2026-12-05
---

## Use case

Resize the window narrow (a side-by-side layout) to keep working in the page.

## Steps

1. Open any page at a normal width (sidebar visible), for example /tasks/create.
2. Make the window narrower than 768px (the script emulates 600x900).
3. Do not click anything.

## Expected

The page stays in front, the nav is collapsed behind the menu button; the drawer opens only when asked.

## Actual

The mobile nav drawer is open as a full-height overlay with a scrim over the page (dialog "Sidebar - Displays the mobile sidebar" in state open). The user has to close it before the page can be read or used: a click on the scrim closes it, Escape does not (the drawer opened without taking focus, so the key goes to the page behind it; `QA-288-dismiss.mjs`). Widening again closes it. Every route does this while the desktop sidebar was open.

Cause (read from code): the vendored `src/lib/components/ui/sidebar/context.svelte.ts` mirrors the desktop `open` into the mobile sheet's `openMobile` in an `$effect` whenever `isMobile` is true ("keep mobile drawer state aligned with canonical open state"). `app-shell.svelte` already works around the first-load version of this (`sidebarOpen = !isMobileViewport.current`, comment about the nav auto-opening on first mobile visit) but not the resize from wide to narrow. Needs a fix in the app code (not `ui/`), for example closing the sheet when the viewport crosses into mobile, or not feeding `open` to the mobile sheet. Possibly intended ("avoids sidebar not showing") but the effect hides the content; raise to the owner if the coder thinks it is a design call.

## Evidence

`.claude/qa/shots/QA-288-before-nav-drawer-open-after-narrowing.png` (also visible in `.claude/qa/shots/QA-224-after-create-form-600x900.png`, where the task form is behind the drawer).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-288-narrow-sidebar-sheet.mjs` (prints the dialog state before narrowing, after narrowing without a click, and after widening); `CDP_PORT=9223 node .claude/qa/scripts/QA-288-dismiss.mjs` (Escape vs scrim click).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
