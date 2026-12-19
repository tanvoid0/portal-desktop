---
id: QA-395
title: 'The "Portal''s dev app isn''t running" gate shows while the daemon is up (503s on first requests)'
status: verified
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

Decided 2026-12-19. `statusRetry.ts` (+ test) and `mobile/connection.svelte.ts`: the first `mobile_status` call retries quietly with backoff (250, 500, 1000, 2000, 3000 ms, about 7 s) on `starting` or `unreachable`; `backend_down` shows the waiting screen at once; a call that still fails is logged with `logger.warn` before the gate shows. `dev-app-gate.svelte` is unchanged. A daemon that is really down but reports `unreachable` delays the gate by about 7 s (deliberate). Checks: 3 new tests, mobile tests pass, `pnpm check` clean. Not seen live: restart the dev app and load a second page.

## Verification

2026-12-19, browser mode (Playwright, Edge) on the dev app. Six hard reloads of /settings/languages then /settings/frameworks (12 loads): the "Waiting for the dev app" gate showed 0 times. Not covered: the retry path itself (a 503 on `mobile_status` could not be simulated from the page) and a real daemon restart. Notes: `qa-batch-11-notes\A.md`.

Later the same day the QA-393 tester saw the dev-app-stopped gate appear once, briefly, while the daemon was up (hot reload of the page was under way, so it may be the rebuild, not the retry). Not reproduced on demand; if it shows again, reopen.
