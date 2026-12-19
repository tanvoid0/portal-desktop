---
id: QA-395
title: 'The "Portal''s dev app isn''t running" gate shows while the daemon is up (503s on first requests)'
status: open
severity: minor
kind: bug
area: shell/dev-app-gate
mode: browser (dev:web)
found: 2026-12-19
---

## Use case

Open `localhost:1420` right after the dev instance is rebuilt or restarted.

## Steps

1. Restart the dev app, load `/settings/languages`, then navigate to `/settings/frameworks`.

## Expected

The page waits and retries quietly, or shows loading, while the daemon is coming up. The gate shows only when it is down.

## Actual

The "Waiting for the dev app" gate (`dev-app-gate.svelte`) showed with two 503 console errors while the daemon was starting; a retry seconds later was fine. Seen in batch 7 (`SEEN-projects-settings.md`).

## Evidence

Observation only; probably a startup window rather than a hard bug. Worth deciding whether 503 should be treated as "starting" and retried silently.

## Fix

<!-- coder -->

## Verification

<!-- tester -->
