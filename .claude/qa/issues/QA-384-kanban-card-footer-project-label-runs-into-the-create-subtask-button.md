---
id: QA-384
title: Kanban card footer, the project label runs into the "Create subtask" (+) button at the new column width
status: verified
severity: minor
kind: ux
area: tasks
mode: tauri
found: 2026-12-10
---

## Use case

Read a board card at a glance: which project it belongs to, who owns it, how many subtasks.

## Steps

1. Tasks, Kanban, 1280x800 (the QA-227 fix made the three columns fit, about 190 px of card each).
2. Look at the footer row of cards that have a project: folder icon + project name on the left, "+" (Create subtask) and the status circle on the right.
3. Open a card (the right rail opens) and look again: the columns get narrower still.

## Expected

The project name truncates (ellipsis) before it reaches the "+" button; label and buttons never overlap, at any column width the board allows.

## Actual

The footer's text block is wider than the room left of the buttons, so it is clipped by nothing and runs under the "+": measured in the running app, the label text reaches 11 px into the "+" button for "Unknown project", 16 px for "email-automation", 5 px for "portal_equalizer"; for "portal_desktop" and "clean-portfolio" it ends exactly at the button's edge (1 px gap, the "+" glyph sits about 8 px further in). With the task rail open the project name and the "+" and circle icons are drawn on top of each other ("portal_desktop" over "+" and "○").

Cause, from the DOM and the source: the footer's meta block has `scrollWidth > clientWidth` (`footerClipped: true`) on every card with a project. In `src/lib/domains/tasks/components/KanbanTaskCard.svelte` (lines 160-182) the meta `div` is `min-w-0` and the project `Button variant="link"` is `min-w-0`, but the vendored `Button` base class carries `shrink-0 whitespace-nowrap`, so the button never shrinks and the inner `span.max-w-[10rem].truncate` only stops at 160 px, wider than the room left beside the `shrink-0` actions `div`. This appeared with the QA-227 change from `min-w-[300px]` to `min-w-[11rem] flex-1` columns; at 300 px there was room. A `shrink` override on that Button (or a smaller max width) is the likely fix; the coder decides.

Principle: nothing may overlap; truncate the flexible part, keep the fixed controls whole.

## Evidence

- `.claude/qa/shots/QA-384-before-card-footer-unknown-project-label-runs-into-plus-button.png` (close crop: "Unknown project" runs into the +).
- `.claude/qa/shots/QA-387-before-cards-say-unknown-project-while-loading.png` and `.claude/qa/shots/QA-227-after-board-three-columns-1280.png` (full board, "Unknown project+" on the first three cards; the second To Do card has the "+" on top of the last letter).
- `.claude/qa/shots/QA-225-after-click-card-opens-detail.png` (rail open: "portal_desktop" drawn over the "+" and circle on the second To Do card).
- Control, a card with no project, no collision: `.claude/qa/shots/QA-384-before-card-footer-project-label-meets-plus-button.png`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-384.mjs` (prints how far each footer label reaches into the + button; run it after the project list has loaded, about 10 s after page load, or every label reads "Unknown project", see QA-387).

## Fix

KanbanTaskCard.svelte: project button/label now shrink (shrink + min-w-0 override the Button base shrink-0), meta block flex-1, so the name truncates before the + button. pnpm check clean; not seen live.

## Verification

Verified.

2026-12-18, mode: dev:web (headless Edge)

Fixtures: 3 tasks "QA card A/B/C" linked to "QA run details" and "QA run details long path" (created via New Task, project picker); all deleted afterwards (plus 3 project-less "QA card one/two/three"; those carried no project).
1. Tasks > Kanban at 1280x800: footer shows folder icon + ellipsized project ("QA run det…") then + and the status circle. Nothing overlaps.
2. Opened a card (right rail): board columns narrow further; label shrinks to "Q." with the + and circle intact. No overlap.
3. 1024 and 800 wide, with and without rail: same, no overlap, footer meta not clipped (scrollWidth == clientWidth on all cards).
Caveat: the old QA-384.mjs probe still prints "overlap" (47-111 px) because it measures the un-truncated text range; the screenshots show ellipsis and no collision.
Screenshots: QA-384-after-kanban-1280.png, -800.png, -1024.png, QA-384-after-kanban-rail-1280.png, -1024, -800.
Not tested: Tauri window.
