---
id: QA-228
title: "At 1024x600 the project Terminal tab is hidden behind the Details panel"
status: verified
severity: minor
kind: ux
area: projects/[id]
mode: tauri
found: 2026-11-30
---

## Use case

Switch to the project terminal in a small window.

## Steps

1. Open a project at 1024x600, Overview tab.

## Expected

All five tabs visible (wrap, scroll or collapse the Details panel).

## Actual

Only the ">_" icon of Terminal shows; the label and most of the tab sit under Details. The tab strip is 467px wide in a 366px column and does not scroll.

Principle: responsive layouts never cover navigation.

## Evidence

`.claude/qa/shots/QA-228-before-terminal-tab-covered.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the Details rail (w-80) docked on every Overview at md+ (768px window), but the row it shares with the tab strip is the pane, which at 1024 is only ~44rem (the app nav takes ~16rem). The strip (29rem, 36rem with the Apps tab) then overflowed its flex column and ran under the rail; the TabsList did not scroll.

Fix, in `src/routes/projects/[id]/+page.svelte`: (1) the row's width is measured (`bind:clientWidth`) and the rail docks only when the row holds strip + w-80 + gap (51rem, 58rem with the Apps tab); below that it folds into the existing Details Sheet via ResponsivePanel's `collapsed`, and the header's Details button shows (`railDocked` follows the same test). Same pattern as CoderShell's adaptiveDock. An effect clears `factsOpen` once the rail docks, so a Sheet left open while widening does not reopen by itself on the next narrowing. (2) The TabsList is `max-w-full justify-start overflow-x-auto`, so on a very narrow window it scrolls instead of being covered. At 1024x600 the full five-tab strip now has the whole pane.

Checks: eslint --max-warnings 0 and prettier --check clean; `pnpm check` 0 errors, 0 warnings (a first run showed one error in src/routes/projects/+page.svelte, another coder's file mid-edit; gone on rerun). Not driven live: no dev app was running (:9222 down, :1420 showed the waiting screen), so the 1024x600 view was not re-shot. Tester should check 1024x600 with and without an Apps tab, and that Details opens as a Sheet.

Also touches QA-220 (same page file).

## Verification

2026-12-15, browser mode on the real DEV daemon, projects `QA verify alpha` (no Apps tab) and `qa-verify-apps` (Apps tab), both deleted afterwards. Scripts: `node .claude/qa/scripts/QA-228.mjs <id> <label>`, `QA-228-sweep.mjs`, `QA-228-sheet.mjs`.

At 1024x600 the five tabs are all visible and end well before the pane edge: Overview, Actions, Env, Backup, Terminal at x 283-744 (`.claude/qa/shots/QA-228-after-plain-1024x600.png`); with the Apps tab six tabs, x 283-845 (`QA-228-after-apps-1024x600.png`). The Details rail is folded away and the header shows a Details button, which opens the Details Sheet (`QA-228-after-apps-details-sheet.png`).

Width sweep 800-2560 for both: the rail docks at pane width 846 for the plain project (not at 796) and at 946 for the Apps project (not at 896), i.e. the 51rem / 58rem thresholds; the rail never overlaps the strip; the Details button hides exactly when the rail docks. Open the Sheet at 1024, widen to 1400 (Sheet gone, rail docked, `QA-228-after-plain-widened-docked.png`), narrow to 1024: the Sheet stays closed (`QA-228-after-plain-renarrowed.png`; same for Apps). Escape and an outside click close the Sheet, focus returns to the Details button. The Details button also shows on the Backup tab, as expected (rail is Overview-only). Console clean.
