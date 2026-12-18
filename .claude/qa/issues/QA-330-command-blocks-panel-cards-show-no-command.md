---
id: QA-330
title: "Cards in the right-hand Command Blocks panel show no command"
status: verified
severity: minor
kind: ux
area: terminal
mode: tauri
found: 2026-12-07
---

## Use case

Tell the Command Blocks apart in the right-hand panel.

## Steps

1. At 1280x800, run commands in a Terminal tab.
2. Look at the Command Blocks panel.

## Expected

Each card is titled with its command.

## Actual

The title is 0 px wide in a 291 px card (`CommandBlock.svelte` header).

## Evidence

`.claude/qa/shots/QA-330-before-command-blocks-panel-no-titles.png`

## Repro

manual - steps above

## Fix

Header row now wraps (flex-wrap) and the command has min-w-24, so metadata drops to a second line instead of squeezing the command to 0 px. Not seen live. No MCP impact.

## Verification

Verified.

- Date: 2026-12-18
- Mode: dev:web (UI http://localhost:1420, daemon 18421) in headless Edge via Playwright, not the Tauri window. PowerShell tab, Block view, right-hand Command Blocks panel open.

**What I ran:** four commands in one tab: `echo qa330-short`, `Get-Item C:\nope` (fails), `cmd /c exit 5` (fails), and a 137-character `Write-Output '...'` line. At 1280x800 and 1024x600 (light and dark) and 800x600 (light). Measured per card in the panel: the `code[title]` element width, whether it is truncated, whether the metadata block (folder, time, exit) is inside the card, and horizontal overflow of card and panel.

**Title (the issue itself): fixed.**
| window | panel / card width | title width (before the fix: 0 px) | long command |
| --- | --- | --- | --- |
| 1280x800 | 307 / 291 | 243 px | one line, ellipsis `Write-Output 'qa330 a deliberat...`, full text in the `title` tooltip and in the output body |
| 1024x600 | 230 / 214 | 166 px | ellipsis |
| 800x600 | 163 / 147 | 99 px | ellipsis |
Every card shows its command at every width, in light and dark; short commands are not truncated except at 800. The row wraps as the fix describes: the folder/time/exit group drops to a second line under the command. History rows for the four commands: 0, 5, 1, 0 (match the card badges).

**1280x800: complete pass.** Metadata (path, time, `exit 5` / `exit 1`) inside the card (metaRight 1206 vs card right 1272), no card or panel overflow.

**Residual, not part of the title bug: the metadata line is wider than the card in a narrow panel.**
- 1024x600: the failed cards (`exit 5`, `exit 1`) have the red exit badge sticking out of the card's right border by about 11 px (badge right edge 1027 vs card right 1016, card `scrollWidth` > `clientWidth`). Cards without a badge fit. Seen in light and dark. See QA-330-after-panel-failed-cards-zoom-1024x600-light.png.
- 800x600: every card overflows (metadata right edge up to 869 vs card right 792); the duration badge is cut off ("6m", "51") and the exit badge is out of sight; the panel gets a horizontal scroll (`panelScrollOverflowX` true). See QA-330-after-panel-failed-cards-zoom-800x600-light.png. The document itself does not overflow.
- Likely cause (read, not tested): in CommandBlock.svelte the metadata div is `flex flex-shrink-0` and the folder path is shown from the viewport breakpoint `md` (768 px), not from the panel width, so at 1024 the path (up to 160 px) still shows next to the badges in a 214 px card. Letting the metadata wrap or shrink (`min-w-0`, path `shrink`/hidden by container width) would fix it.
- I did not run the old build, so I cannot say how the overflow looked before; with a 0 px title it was hidden behind the missing command. I treat it as a separate, minor layout issue and recommend filing it as a new QA issue rather than reopening this one, since the case in this issue (cards untitled at 1280x800) is gone.

**Evidence (same folder):**
- QA-330-after-command-blocks-panel-1280x800-light.png, QA-330-after-command-blocks-panel-1024x600-light.png, QA-330-after-command-blocks-panel-1024x600-dark.png, QA-330-after-command-blocks-panel-800x600-light.png
- QA-330-after-panel-zoom-<WxH>-<theme>.png (panel top, long command card)
- QA-330-after-panel-failed-cards-zoom-1024x600-light.png and ...-800x600-light.png (failed cards: badge past the border / clipped)

**Cleanup:** each run's tab was removed over rpc by tab id (process killed, session deleted, History cleared). No running terminal process of mine is left and no History rows remain for my tab ids.
