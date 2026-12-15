---
id: QA-252
title: A source that fails to connect shows its error in the sidebar with no Retry, and "Vault is locked" has no Unlock action
status: verified
severity: minor
kind: ux
area: database (Mongo shown; SQL and Redis branches use the same markup)
mode: tauri
found: 2026-12-03
---

## Use case

A Mongo source fails (host down, vault locked, wrong password) and the owner fixes the cause, then wants to try again.

## Steps

1. `node .claude/qa/scripts/QA-252.mjs` (unreachable source). Add `--lock` to lock the dev instance's vault and see the
   locked case (restart the dev instance afterwards to unlock).
2. Look at the failed source in the sidebar for a Retry / Unlock button.

## Expected

CLAUDE.md: the `Vault is locked` text is kept "so the UI can show an unlock button", and failed queries elsewhere
offer Retry (the main pane's `PageError` does). The sidebar error should have Retry, and for a locked vault an
Unlock button (`vaultGate.ensureUnlocked()`).

## Actual

Every connect failure is a bare red `<p>` (`SourceNode.svelte`, the `dbs.isError` / `collections.isError` branches).
Verified:

- vault locked: dismissing the unlock dialog ("Not now") leaves `Error: Vault is locked - unlock it to connect to this database.`
  on every vault-backed source; 0 Unlock / Retry buttons. With seven vault-backed Mongo sources the unlock dialog re-appeared
  after each "Not now" (three times in one reload), and the only way to try again is to reload the page.
- host down: the source shows `Loading...` for about 16 s (the driver's server-selection timeout; no spinner, no hint that it is
  waiting on a connection), then the QA-242 dump, again without Retry.
- `mongodb+srv://` is refused with a clear one-line message (good) and a malformed URI gives
  `invalid MongoDB connection string` (good; deliberately generic so the password is not echoed). Both are dead ends without Retry.

## Evidence

`.claude/qa/shots/QA-252-before-failed-source-no-retry-2.png` (unreachable host),
`QA-252-before-vault-locked-no-unlock-action.png` (vault locked),
`sweep-database-mongo-vault-locked-unlock-dialog.png` (the unlock dialog itself, which works).

- Also affects Redis (2026-12-03): failed Redis sources (`cannot connect to Redis (Io)` / `(AuthenticationFailed)`) show red text in the sidebar with no Retry/Unlock; the TLS-mismatch source says only `Loading...` for 15.9 s first (react-query `retry: 1`, 8 s connect timeout). The data pane does have Retry (`Scan failed ... Retry`), the sidebar entry does not. Shot `.claude/qa/shots/QA-257-before-tls-mismatch-reads-cannot-connect-io.png`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-252.mjs [--lock]`

## Fix

Root cause: `SourceNode.svelte` rendered every connect failure (Mongo, SQL and Redis branches) as a bare red `<p>`, with
react-query's default `retry: 1` and refetch-on-mount/focus, so a down host showed "Loading..." for ~16s and a locked
vault re-opened the unlock dialog after each "Not now".

Changes (`SourceNode.svelte`, all three branches share one handler):
- Failed source shows the error in a `role=alert` with a Retry button; Retry is aria-disabled and spins while it runs.
- When the error text contains "Vault is locked" there is also "Unlock vault" (desktop window only, through
  `vaultGate.ensureUnlocked()`); on success the vault-locked errored sources are refetched. Cancel returns false, so no loop.
- Pending now reads "Connecting..." with a spinner (was a bare "Loading...").
- Connect queries use `retry: false` and do not refetch on mount/focus once failed, so the dialog does not return after
  "Not now". A cached vault-locked error is retried on mount once the vault is unlocked; other connect errors stay until Retry.
- Review round: a failed refresh of an already loaded source keeps the tree and shows a banner above it; the post-unlock
  refetch is limited to errors containing "Vault is locked".

Redis sidebar entries use the same code. Checks: `pnpm check` 0 errors 0 warnings; eslint and prettier clean.
Caveats: verified with simulated failures; no real unreachable host and no real vault unlock (the dev daemon is headless,
vault locked). The Unlock button and dialog path were exercised through a shim of Tauri's JS bridge in the browser, not
in the real window: check it once there.

## Verification

Written into this file by the lead from the batch-4 session notes (that session could not edit `.claude/` and could not commit; the lead committed its work).

date: 2026-12-15
mode: browser on http://localhost:1420 with Playwright network interception. Not the desktop window.
verdict: VERIFIED for Retry, Connecting..., no re-prompt loop and the Mongo/SQL/Redis markup; the "Unlock vault" button was NOT exercised.

#### What I could and could not do
No source on this instance was failing for real (the Mongo and SQLite sources connected, the dev vault is locked but holds no vault-backed source in the list). So I mocked the failures in the browser only: `page.route` on `/rpc/db_list_sources` added four FAKE sources (never reached the backend), and `/rpc/db_mongo_list_databases`, `db_list_tables`, `db_redis_list_databases` were answered with HTTP 500 for them:
- Mongo "Vault is locked - unlock it to connect to this database." (code vault_locked)
- Postgres "connection refused (os error 111)"
- Redis "cannot connect to Redis (AuthenticationFailed)"
- slow Mongo: 6 s delay, then "Server selection timeout"
The real Mongo source's first `list_databases` was delayed 2.5 s and failed once, then passed through to the real backend.

#### Results
- Pending: the real and slow Mongo sources read "Connecting..." with a spinner (`role=status`) (was "Loading...").
- Failed: every failed source shows its message plus a Retry button inside a `role=alert` block (Mongo, SQL, Redis; also the "Retry" in the SQL block sits under the edit switch).
- No loop: after 9 s, and again after 7.5 s more plus a window blur/focus/visibilitychange, every source had been called exactly once (counts logged). No dialog opened.
- Retry on the real source: shows Connecting..., then the real database list; Retry is gone; call count 2.
- Retry on the fake sources: exactly one new call per click; a double-click made one call (guard works); Enter on the focused Retry works (+1 call).
- "Unlock vault": 0 in the browser by design (`backend.can('vault_status')` is false), Retry is the only action. The Unlock path (needs the real window and the vault gate) was not tested.
- Collection-level failure (`list_collections`) uses the same `failed` snippet; not separately mocked.

Shots: QA-252-after-failed-sources-connecting-and-retry-pending.png, QA-252-after-failed-sources-with-retry-light.png.

#### Observation (not the issue)
After pressing Enter on Retry for a source that never connected, focus falls to `<body>`: the failed block is replaced by the "Connecting..." line, so the button that had focus is removed, and the new Retry does not get focus back. `aria-disabled` on Retry was clearly meant to keep focus, but `working()` takes precedence for a source with no data. Suggest a new minor a11y issue (next free id is QA-393).
