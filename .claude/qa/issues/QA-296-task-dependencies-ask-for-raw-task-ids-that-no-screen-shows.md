---
id: QA-296
title: New Task > Advanced Settings asks for "Blocked By (Task IDs)" and "Blocks (Task IDs)" but task ids are not shown on any card or list
status: fixing
severity: minor
kind: ux
area: tasks/create
mode: tauri
found: 2026-12-04
---

## Use case

Say "this task is blocked by that one".

## Steps

1. Tasks > New Task > scroll to "Advanced Settings" and open it.
2. Read the Dependencies fields.
3. Go back to the board and look for the id of another task.

## Expected

A task picker (search by title), as the Project field has.

## Actual

- Two free-text fields labelled "Blocked By (Task IDs)" and "Blocks (Task IDs)".
- No board card or list row shows an id. The only places a number appears are the breadcrumb on the detail page ("#664") and a hidden right-click > "Copy ID". A newcomer has no way to know what to type, nor what format (comma separated?) is expected; no placeholder or help text.
- "Recurring Task" sits under the same "Advanced Settings" heading with its own "Select pattern..." field, so the section is long and unlabelled as to what is optional.
- Also on the basic form: "Actual Time (minutes)" is shown, prefilled 0, when creating a task that has not started.

Principle: recognition over recall; do not ask users to type internal identifiers.

## Evidence

`.claude/qa/shots/QA-296-before-dependencies-ask-for-task-ids.png`.

## Repro

Manual, steps above. Did not try saving a dependency.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
