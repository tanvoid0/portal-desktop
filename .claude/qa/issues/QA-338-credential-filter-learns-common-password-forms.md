---
id: QA-338
title: "The credential filter learns common password forms"
status: open
severity: minor
kind: bug
area: learning
mode: tauri
found: 2026-12-07
---

## Use case

Use the Terminal with learning on and not have passwords stored.

## Steps

1. Learning On.
2. Run (or send to `/rpc/learn_pattern`) the commands under Actual with a fake value.

## Expected

Refused like `API_TOKEN=` and `curl -u user:pass`.

## Actual

Stored (via the rpc, same Rust gate as the Terminal; rows forgotten afterwards):

- likely to matter: `export DB_PASS=x`, `export db_pass=x`, `PGPASS=x`, `$env:DB_PASS = "x"`, `docker run -e DB_PASS=x img`, `curl -su bob:x`, `curl -sSu bob:x`, `Connect-Thing -Pass x`
- other tools' flags: `plink -pw x`, `7z a -px`, `zip -P x`, `openssl ... -passin pass:x`, `smbclient -U bob%x`, `ssh-keygen -N x`
- documented limits (plain argument / ordinary name): `net user bob x /add`, `htpasswd -b f bob x`, `echo x | sudo -S`, `echo x | docker login --password-stdin`, `gh secret set N --body x`, `$pw = "x"`, `?key=x`, a short token in `https://tok@host`, `export TOKEN="ab x"`, `echo "password is x"`

## Evidence

The page does say the check is a best guess.

Where: `portal-core/src/utils/logger.rs` redact rules (so the log keeps these shapes too).

## Repro

manual - steps above

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
