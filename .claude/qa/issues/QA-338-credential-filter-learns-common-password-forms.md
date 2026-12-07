---
id: QA-338
title: "The credential filter learns common password forms"
status: verified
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

## Decision

2026-12-07, owner: keep QA-305 (learning stores every shell-reported command) and fix the likely
password forms here. Rows already stored are not rescanned.

## Fix

Root cause: the redact rules knew `PASSWORD`/`TOKEN`/`KEY` names, a lone `curl -u` and a few tools,
none of the forms listed.

Fix: new rules for `*_PASS`, `PGPASS`, `SSHPASS`, `DBPASS`, `PASS=`; bundled `curl -su`/`-sSu`;
`-Pass`/`--pass` (not `env:`, `file:`, `fd:`, `stdin`); and all six "other tools" (PuTTY `-pw`,
7z/rar `-p…`, zip/unzip `-P`, openssl `pass:`, Samba `-U user%…`, ssh-keygen `-N`/`-P`). Learning
and the log share them. The documented limits are unchanged.

When re-testing use a fake value of 3+ characters (e.g. `hunter22`): the name, `curl` and `-Pass`
forms ignore 1-2 character values, like the older rules, so a literal `x` is still stored there
(that is also what keeps `ffmpeg -pass 1` learnable).

After review: switches such as `SKIP_PASS=true` are left alone; `zip`/`7z`/`rar` count only where a
command starts (so `gradle zip -P …` is not zip, and a log line like `Running: zip -P x` is not
redacted); a flag's value must be on the same line; `curl` and the other new tool rules stop at
`;`, `|`, `&&` and ignore those inside quotes. Added `*PASSPHRASE` names, `--passphrase`,
`openssl -k`/`-K`, `ldapsearch -w` (and its siblings) and `mosquitto_pub -P`. The panic-log test now
retries: it raced other tests for the log's lock.

Files: `src-tauri/portal-core/src/utils/logger.rs`,
`src-tauri/portal-core/src/domains/learning/services/learning_service.rs` (tests only).

Checks: `cargo test --lib` for logger, sync and learning (38 passed; each rule has catch and
leave-alone cases), `cargo clippy --lib --tests` (no warnings in touched files), `cargo check`. Not
rerun through `/rpc/learn_pattern` on a running app.

## Verification

2026-12-07, mode tauri, throwaway instance 2 (daemon 18422), main 33d91858 + the uncommitted fixes,
database started empty, fake value `hunter22` only. **Result: verified.**

- `PORTAL_RPC_PORT=18422 node .claude/qa/scripts/QA-338.mjs` (`/rpc/learn_pattern`): all 8 "likely to
  matter" forms, all 6 "other tools" forms, the 5 added after review and 6 realistic variants
  refused; 22 of 22 neighbouring ordinary commands still learned (`ffmpeg -pass 1`,
  `SKIP_PASS=true`, `unzip -p`, `7z x -p-`, `ssh-keygen -N ""`, `-passin env:`, port flags, ...).
  No stored row held the value; all created rows forgotten.
- Real Terminal (`QA-338-terminal.mjs`): `echo qa340-keep-me` learned; `$env:DB_PASS = "hunter22"; ...`
  and `curl.exe -su bob:hunter22 ...` not learned (log: "A command holding a credential was not
  learned", twice). `portal.jsonl` holds the value on 0 lines.
  `.claude/qa/shots/QA-338-after-terminal-password-commands.png`.
- Seen, outside this issue: Terminal history (`terminal_command_history`, local, left out of the
  sync backup) keeps those command lines as typed.

Not tested: the documented limits (unchanged by design).
