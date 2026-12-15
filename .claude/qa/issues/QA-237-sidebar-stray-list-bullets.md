---
id: QA-237
title: "Stray list bullets poke out of the left edge beside every expandable sidebar item"
status: verified
severity: polish
kind: ux
area: shell (sidebar)
mode: tauri
found: 2026-11-30
---

## Use case

Scan the sidebar.

## Steps

1. Look at the left edge beside SDK Manager, Projects, GitHub, Utilities.

## Expected

No marks.

## Actual

A half-clipped black dot sits at the window edge on every screen, in both themes. I took it for an unread or status indicator.

Principle: every mark on screen should mean something.

## Evidence

`.claude/qa/shots/QA-237-before-bullets-at-edge.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: the expandable sidebar entries rendered `li` elements with no `ul` parent, so the browser kept its default bullets. `nav-section-list.svelte` (commit `1befd35c`) now wraps them in a `ul` with each entry in an `li`.

Checks (whole batch): `pnpm check` 0 errors and 0 warnings; `pnpm lint` passed; `cargo clippy --all-targets -- -D warnings` clean in `portal-core`.

## Verification

2026-12-15, browser UI on `localhost:1420` against the dev daemon on 18421 (not the real window), by `qa-tester` in the batch-3 session. That session could not edit `.claude/` (a hook refuses it), so the lead wrote this section from its report; the tester notes themselves were not re-read.

- Verified: all 31 sidebar items draw no bullet, in light and dark, collapsed and expanded, at 1280 and 1024 wide.
- Evidence: `QA-237-after-sidebar-light-1280-expanded.png`, `QA-237-after-sidebar-dark-1024-expanded.png`, `QA-237-after-sidebar-submenu-zoom.png` and the other `QA-237-after-*` shots.
