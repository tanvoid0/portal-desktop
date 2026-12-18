---
id: QA-328
title: The plain Terminal view draws a solid black strip with a small arrow under the last row, in the light theme too
status: fixed
severity: polish
kind: ux
area: terminal (Terminal.svelte, plain Terminal view)
mode: tauri
found: 2026-12-07
---

## Use case

Use a terminal tab in the plain Terminal view. For Command Prompt and WSL that is the only view they have.

## Steps

1. Terminal, light theme, profile "Command Prompt", New tab (or switch a PowerShell tab to "Terminal view").
2. Look at the bottom edge of the terminal, just above the input bar.

## Expected

The terminal's background runs to its bottom edge, in the theme's terminal colour.

## Actual

A solid black strip, 9 px tall and as wide as the terminal, with a small white down-arrow at its right end. The panel around it is `rgb(250, 250, 250)`. Seen in Command Prompt, WSL and PowerShell tabs at 1280x800.

Measured: `.xterm-viewport` has `background-color: rgb(0, 0, 0)` and ends at y=730; the last text row ends at y=721 (35 rows). The remainder of the viewport shows through, together with the bottom arrow of its scrollbar. `Terminal.svelte` (the `<style>` block around line 158) forces `.xterm-viewport` to `height: 100%` and sets no background.

Not caused by the QA-326 fix: the same strip is in `shots/QA-326-before-wsl-block-spinner.png`, taken on main. QA-021 reported a black bar like this and verified it gone on 2026-11-06, so it has come back or that check ran at a size where the rows filled the pane (not checked which).

Principle: a theme applies to the whole surface; no stray library default shows through (restraint, consistency).

## Evidence

`.claude/qa/shots/QA-328-before-black-strip-under-terminal-view.png`; script output: `{"theme":"light","viewportBg":"rgb(0, 0, 0)","panelBg":"rgb(250, 250, 250)","viewportBottom":730,"lastRowBottom":721,"rows":35}`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-328.mjs` (throwaway instance 2; exits 1 while the strip is there)

## Fix

Terminal.svelte makes .xterm-viewport background transparent so the parent terminal-background shows under the last row; pnpm check clean. Not seen live at several window heights.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
