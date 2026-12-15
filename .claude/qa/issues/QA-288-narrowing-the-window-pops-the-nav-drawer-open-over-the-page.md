---
id: QA-288
title: "Narrowing the window below 768px opens the navigation drawer by itself and covers the page"
status: verified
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

Root cause: the vendored `src/lib/components/ui/sidebar/context.svelte.ts` mirrored the desktop `open` into the mobile
sheet's `openMobile` in an `$effect` whenever the viewport was mobile, so narrowing the window below 768px opened the
drawer. Separately, a `hidden` sidebar tooltip stayed on the Escape stack and swallowed the first presses (Escape took three
presses to close the drawer).

Changes:
- `src/lib/components/ui/sidebar/context.svelte.ts`: mirror removed. `openMobile` starts closed and is reset (`$effect.pre`,
  tracking only `IsMobile.current`) each time the viewport crosses 768px. It opens only through `toggle()` (SidebarTrigger,
  Ctrl+B) or `setOpenMobile`. Desktop `open`, `setOpen` and the cookie are untouched.
- `src/lib/components/shell/sidebar-tooltip.svelte` and `src/lib/components/ui/sidebar/sidebar-menu-button.svelte`: the
  tooltip is `disabled` instead of only `hidden` when expanded or on mobile (collapsed desktop rail tooltips still work).
- Comment-only edits in `src/lib/components/layout/app-shell.svelte` and `src/lib/components/shell/shell-sidebar-layout.svelte`.

Checked by the coder in Edge on :1420 (the CDP scripts cannot run without a window): narrowing to 600px does not open the
drawer; trigger and Ctrl+B open it; one Escape closes it; scrim click closes; widening then narrowing does not reopen it;
desktop toggle works. A `reviewer` pass (read only) found no defects.
Not checked: the real Tauri window.

## Verification

Written into this file by the lead from the batch-4 session notes (that session could not edit `.claude/` and could not commit; the lead committed its work).

date: 2026-12-15
mode: browser on http://localhost:1420 (Edge via Playwright, real backend through the dev daemon). Viewport resized with setViewportSize; not the desktop window.
verdict: VERIFIED

#### Rerun (script: scratchpad t288.mjs, run on /tasks/create light, /projects dark and light, /database light, /settings dark, /tasks light, / dark)
- 1280 wide, sidebar expanded, then narrowed to 600x900 without any click: no dialog, no scrim (`[data-slot=sheet-overlay]` 0), body not locked. (Was: drawer open over the page.)
- First load directly at 600 wide on / and /database: no drawer.
- Trigger ("Toggle Sidebar") opens the drawer; focus lands on the first button inside it; ONE Escape closes it.
- Ctrl+B opens it, one Escape closes it; Ctrl+B twice ends closed.
- Tooltip case (the reported Escape swallow): hover a nav item in the drawer, Tab twice, Escape -> closed with one press.
- Scrim click (595,450) closes.
- Open drawer, resize 600 -> 700 (still mobile): stays open (no flip). Widen to 1280: drawer gone, desktop sidebar expanded. Narrow again: not reopened.
- Desktop: Toggle Sidebar collapses to the icon rail (48 px) and expands (256 px); Ctrl+B does the same; tooltip "SDK Manager" shows when hovering a rail icon; no tooltip when the sidebar is expanded. On /tasks, which has a second page sidebar, the page sidebar is untouched.
- Light and dark; no console errors.

Shots (names include route and theme): QA-288-after-narrowed-600x900-*.png, QA-288-after-drawer-opened-by-trigger-*.png, QA-288-after-collapsed-rail-tooltip-*.png, QA-288-after-drawer-open-dark-600x900-home.png.

#### Caveats
- Not run in the real window (webview resize/min-size); the 600 px viewport is emulated.
- My first run hit a stuck `pointer-events:none` on body; that was my own test clicking a Select on /tasks/create and Ctrl+B/Escape while its popover was open, not the sidebar. Not reproduced with the drawer alone (open/close at 0-1000 ms delays all clean).

#### Observation (not this issue)
Choosing a destination in the mobile drawer (e.g. Documents) navigates but leaves the drawer open over the new page (dialogs after navigation = 1 on every route tried). Nothing in the app calls `setOpenMobile(false)` on navigation, so it is most likely not new, but it is the next thing a narrow-window user hits. Suggest a separate minor ux issue.
