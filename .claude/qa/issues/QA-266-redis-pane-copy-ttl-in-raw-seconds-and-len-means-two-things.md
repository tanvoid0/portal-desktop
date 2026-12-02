---
id: QA-266
title: Redis pane copy - TTL shown as raw seconds ("99999999770s"), "len" means bytes for strings and elements for collections
status: open
severity: polish
kind: copy
area: database/redis
mode: tauri
found: 2026-12-03
---

## Use case

Read a key's header line (`type  ttl  len`) at a glance.

## Steps

1. Open `qa:ttl:huge` (`EX 99999999999`) and a 3,600 s key in the QA container (db4 / db0 in the lead's fixtures), or any
   key with a TTL; compare with a 12-byte string and a 500-element list.

## Expected

TTL humanized next to or instead of the raw number (`59 min`, `3 d`, `expires 2026-12-03 18:40`), with the exact seconds on hover;
"size" and "items" as separate labels.

## Actual

- `{v.ttl}s` is printed raw: `99999999770s`, `3599s`, `8s`. The TTL box right below also holds seconds, which is fine for an
  input, but the header is for reading. A TTL that counts down is shown frozen at its load-time value (see QA-265).
- `len 12` for a 12-byte string, `len 500` for a 500-element list, `len 2097157` for a 2 MiB string: one label, two units
  (`STRLEN` bytes vs `LLEN`/`HLEN`/`SCARD`/`ZCARD`), and the truncation note then switches to `1 MiB of 2097157` (QA-260).
- Checked and fine: the confirm text uses `\u{202e}`-style escapes; pasting `SET qa:r266:paste "a\u{202e}b\u{200b}c"` into
  `redis-cli` stores the intended bytes, so the dialog text is directly runnable.

## Evidence

Value panel header in `.claude/qa/shots/sweep-database-redis-value-qa-zset-special.png` (`zset  no expiry  len 7`);
text from the probe: `string | 99999999770s | len 1`, `string | 8s | len 1`.

## Repro

manual - open any key with a TTL.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
