---
id: QA-328
title: The plain Terminal view draws a solid black strip with a small arrow under the last row, in the light theme too
status: verified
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

Verified.

- Date: 2026-12-18
- Mode: dev:web (UI http://localhost:1420, daemon 18421) in headless Edge via Playwright, not the Tauri window. Browser colour scheme set to light or dark; page `html.dark` matched in every run. Screenshots taken at 3x device scale, bottom edge cropped to 360x70 CSS px.

**What I ran:** per window size and theme, a Command Prompt tab (plain Terminal view, `echo qa328-cmd`) and the PowerShell tab switched to "Terminal view (interactive apps)" (`echo qa328-ps`). Measured `.xterm-viewport` computed background, viewport bottom vs last text row bottom, the first opaque ancestor colour, and sampled screenshot pixels inside the strip area.

**Results (all 12 combinations, cmd and ps tab identical):**

| window | theme | viewport bg | viewport bottom / last row bottom | strip | strip pixels | panel colour |
| --- | --- | --- | --- | --- | --- | --- |
| 1280x800 | light | rgba(0, 0, 0, 0) | 730 / 721 | 9 px | rgb(250, 250, 250) | rgb(250, 250, 250) |
| 1280x800 | dark | rgba(0, 0, 0, 0) | 730 / 721 | 9 px | rgb(18, 18, 18) | rgb(18, 18, 18) |
| 1024x600 | light | rgba(0, 0, 0, 0) | 530 / 517 | 13 px | rgb(250, 250, 250) | rgb(250, 250, 250) |
| 1024x600 | dark | rgba(0, 0, 0, 0) | 530 / 517 | 13 px | rgb(18, 18, 18) | rgb(18, 18, 18) |
| 1920x1080 | light | rgba(0, 0, 0, 0) | 1010 / 1010 | none (rows fill the pane) | n/a | rgb(250, 250, 250) |
| 1920x1080 | dark | rgba(0, 0, 0, 0) | 1010 / 1010 | none | n/a | rgb(18, 18, 18) |

At 1280x800 the numbers (730 / 721, 35 rows, 9 px) are exactly those of the original issue (`viewportBg rgb(0, 0, 0)` there), so the layout is unchanged and only the colour is fixed: the 9 px and 13 px bands are now the terminal's own background (`bg-[var(--terminal-background)]`), the same pixel value as the body of the terminal and as the area below the edge. No black strip, no arrow, in light or dark. Also `.xterm` itself is transparent.

**Result:** verified at all three sizes, both themes, both the Command Prompt tab and the PowerShell tab in Terminal view.

**Evidence (same folder):**
- QA-328-after-cmd-<WxH>-<theme>.png and QA-328-after-ps-terminalview-<WxH>-<theme>.png (full window, 6 each)
- QA-328-after-cmd-<WxH>-<theme>-zoom-bottom-edge.png and QA-328-after-ps-<WxH>-<theme>-zoom-bottom-edge.png (zoomed bottom edge, 6 each)

**Residuals:** none for this issue. One unrelated thing in SEEN-terminal.md (grey scrollbar thumb at 1024x600 dark).

**Cleanup:** the tabs these runs created were removed over rpc by tab id (cmd tabs also via the tab's close button). No running terminal process of mine is left and no History rows remain for my tab ids.
