---
id: QA-232
title: "System \"Top processes\" lists five by CPU only, so I cannot tell what is using memory"
status: verified
severity: minor
kind: ux
area: system
mode: tauri
found: 2026-11-30
---

## Use case

"How is my machine doing?" The footer showed RAM 97% in red; who is using it?

## Steps

1. System page, scroll to Top processes.

## Expected

Sortable CPU and Memory columns (or "Top by memory"), and the heading says what it is ranked by.

## Actual

Five rows ordered by CPU, headers not clickable, ranking not stated. The biggest memory users need not appear at all, and rows of 17 MB sit at the top of a "top processes" list.

Principle: a dashboard should answer the question it raises.

## Evidence

`.claude/qa/shots/QA-232-before-top-processes-cpu-only.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

Root cause: `system_details` kept only the 5 busiest processes by CPU, so the page had no memory leaders to show, and the table had one fixed order with a bare "Top processes" heading.

Fix: the backend now returns the top 5 by CPU plus the top 5 by memory, each process once (`busiest_processes`). The Memory and CPU column headers are buttons (`aria-sort`) that rank the list by that column (default CPU, as before); the heading reads "Top processes by CPU" or "Top processes by memory" and the ranked column is the one in full-strength text. Ranking is `topProcesses` in the disk utils.

Files: `src-tauri/portal-core/src/domains/disk/disk.rs`, `src/lib/domains/disk/generated/SystemDetails.ts` (doc comment only, matches the Rust one), `src/lib/domains/disk/utils.ts`, `src/lib/domains/disk/utils.test.ts`, `src/routes/system/+page.svelte`.

Checks: `cargo test busiest_processes` 2 passed; `cargo clippy --all-targets -- -D warnings` (portal-core) clean; vitest `utils.test.ts` 10 passed; `pnpm check` 0 errors 0 warnings; eslint `--max-warnings 0` and prettier `--check` clean on the changed files. Not looked at in a running window: the new Rust has to be in the running backend for the memory rows to appear. Wire shape unchanged (same `processes` array, up to 10 rows instead of 5).

Also touches QA-233 (same page).

## Verification

2026-12-15, browser mode on the real DEV daemon (rebuilt Rust running: memory rows present). Script: `node .claude/qa/scripts/QA-232.mjs`, `QA-232-narrow.mjs`, `QA-232-dark-kbd.mjs`.

/system, Top processes: default heading "Top processes by CPU", CPU header `aria-sort=descending` (`QA-232-after-top-processes-cpu.png`). Click the Memory header: heading becomes "Top processes by memory", rows reorder claude.exe 715 MB, MsMpEng.exe 628 MB, Riot Client.exe 586 MB, node.exe 556 MB, Discord.exe 504 MB, Memory `aria-sort=descending` (`QA-232-after-top-processes-memory.png`). Compared with `Get-Process | sort WorkingSet64`: same order and sizes. MsMpEng (0.0% CPU) and Riot Client (0.0%) are idle high-memory processes that the CPU list never showed. Click CPU again: back to the CPU order. Keyboard: Enter on Memory and Space on CPU both switch it. Narrow: 1024x600 (`QA-232-after-top-processes-memory-1024.png`) and 700px wide (`...-700.png`) fit, no horizontal overflow; dark theme fine (`QA-232-after-top-processes-memory-dark.png`). Console clean.
