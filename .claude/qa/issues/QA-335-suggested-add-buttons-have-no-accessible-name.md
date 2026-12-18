---
id: QA-335
title: "The \"+\" buttons in Suggested have no accessible name"
status: verified
severity: minor
kind: ux
area: settings/languages, settings/package-managers
mode: tauri
found: 2026-12-07
---

## Use case

Add a suggested language or package manager with a screen reader.

## Steps

1. Settings > Languages > Suggested.

## Expected

Each "+" button says which item it adds.

## Actual

14 of 14 per-item "+" buttons have no text, aria-label or title; a screen reader hears "button" with nothing saying which language it adds. Package Managers uses the same component.

## Evidence

`.claude/qa/shots/QA-335-before-suggested-add-buttons-have-no-name.png`

Where: `settings/components/shared/ItemSuggestedList.svelte` (add `aria-label="Add {item.name}"`).

## Repro

manual - steps above

## Fix

Added aria-label and title "Add {item.name}" to the per-item + button in ItemSuggestedList.svelte (shared by languages and package managers). pnpm check clean; not seen live.

## Verification

Verified.

QA-335: the "+" buttons in Settings > Suggested now have an accessible name.

- Date: 2026-12-18
- Mode: dev:web (http://localhost:1420, daemon 18421) in headless Edge via Playwright, 1280x1000. Not the Tauri window. Build under test: branch autopilot/board-2026-12-18 with 237b9ddc. Scripts: `q335.cjs` and `q335b.cjs` in `C:\Users\tanvo\AppData\Local\Temp\claude\s\560886297483\scratchpad`.

**What I ran**

For each of Settings > Languages, Package Managers and Frameworks (same `ItemSuggestedList.svelte`): open the page, click the "Suggested" tab, then inspect the tab panel two ways: Playwright role locators (`getByRole('button', { name })`, which use the computed accessible name) and the full accessibility tree from CDP `Accessibility.getFullAXTree`. For every row I compared the item name shown on the row with the button on that row.

**Results**

- Languages (tab "Suggested (18)"): 18 rows, 18 per-item buttons, all named `Add <name>` and matching their row exactly (HTML, CSS, Python, Rust, Go, Java, C#, PHP, Ruby, Swift, Kotlin, Dart, C, C++, Rust, Haskell, Elixir, F#). Also 5 "Add All" buttons (one per group, text name). 23 buttons in the panel, 0 without text, aria-label or title.
- Package Managers (tab "Suggested (15)"): 15 rows, 15 buttons named `Add yarn`, `Add bun`, `Add pip`, `Add pipenv`, `Add poetry`, `Add conda`, `Add cargo`, `Add go mod`, `Add maven`, `Add gradle`, `Add composer`, `Add bundler`, `Add gem`, `Add nuget`, `Add dotnet`; every one matches its row. 8 "Add All" buttons. 0 unnamed.
- Frameworks (tab "Suggested (29)"): 29 rows, 29 buttons, all matching; 0 unnamed. Not in the issue, same component.
- Every per-item button has both `aria-label="Add <name>"` and `title="Add <name>"` (checked per row; both equal `Add <row name>`).
- Accessibility tree, whole page: Languages 59 buttons, Package Managers 59, Frameworks 73; empty-name buttons in all three: 0. (The "Add <x>" count there is one higher than the row count because the header's "Add Language" / "Add Package Manager" / "Add Framework" button matches the pattern.)
- Original bug was 14 of 14 unnamed; now 0 unnamed. The Languages Suggested count is 18 here because this dev database has only JavaScript and TypeScript added, so a different set is suggested than at filing time.
- No console errors.
- Shots: `QA-335-after-suggested-languages.png`, `QA-335-after-suggested-package-managers.png`, `QA-335-after-suggested-frameworks.png`, plus `QA-335-after-suggested-languages-focus-first.png` and `QA-335-after-suggested-package-managers-focus-first.png` (first "+" button focused). The visual layout is unchanged (icon-only ghost button); the name is invisible by design.

**Residuals**

- Two rows have the same accessible name "Add Rust" in Languages (Rust is listed under both Backend and Systems), so a screen reader user cannot tell them apart; see SEEN-projects-settings.md.
- Not tested: a real screen reader (I used the accessibility tree), the native `title` tooltip on hover (attribute present, tooltip not rendered by headless Edge screenshots), the Tauri window.

**Cleanup**

No "+" or "Add All" button was clicked; no entries added, edited or deleted. Settings lists are as found: Languages 2, Package Managers 2, Frameworks 3. Screenshots kept in this folder.
