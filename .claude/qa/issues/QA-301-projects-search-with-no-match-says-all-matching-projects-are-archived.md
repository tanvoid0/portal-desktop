---
id: QA-301
title: Projects search with no match says "All matching projects are archived - turn on Show archived", even when nothing matches at all
status: open
severity: minor
kind: copy
area: projects
mode: tauri
found: 2026-12-04
---

## Use case

Search for a project that is not there (for example one I just deleted, or a typo).

## Steps

1. Projects list ("Show archived" off).
2. Type `zzzzqqqq` in "Search projects...".
3. Read the empty state. Then turn "Show archived" on.

## Expected

"No projects match 'zzzzqqqq'." The archived hint only when at least one archived project would match.

## Actual

- Off: "No projects found. All matching projects are archived - turn on "Show archived" to see them." That is false: no project matches.
- Turning "Show archived" on gives "No projects found. Try adjusting your search criteria." - the true message.
- The same false hint appeared after I deleted the fixture project `qa-enduser-app` and searched its name, so a user who just removed a project is told it is archived (and might think the delete only archived it) when it is gone.

Principle: error/empty copy must be true; a wrong explanation sends the user down a wrong path.

## Evidence

`.claude/qa/shots/QA-301-before-search-no-match-says-archived.png`.

## Repro

Manual, steps above (typed text only; no data changed).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
