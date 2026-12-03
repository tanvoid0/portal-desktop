---
id: QA-252
title: A source that fails to connect shows its error in the sidebar with no Retry, and "Vault is locked" has no Unlock action
status: open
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

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
