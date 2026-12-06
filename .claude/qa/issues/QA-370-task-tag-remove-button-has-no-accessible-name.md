---
id: QA-370
title: Task form tag remove (x) button has no accessible name
status: open
severity: minor
kind: a11y
area: tasks/create, tasks/[id]/edit
mode: tauri
found: 2026-12-07
---

## Use case

Remove a tag from a task, with a screen reader or any tool that goes by control names.

## Steps

1. Tasks > create.
2. Type `qa-tag` in "Add a tag..." and press Enter.
3. Read the name of the x button inside the tag chip.

## Expected

A name that says what it does, for example "Remove tag qa-tag".

## Actual

The button holds only an icon: no `aria-label`, no `title`, no text. Its name reads as an empty string.
`src/lib/domains/tasks/components/TaskTagInput.svelte`, the `Button` next to the tag text.

## Evidence

`.claude/qa/shots/QA-370-before-tag-remove-no-name.png`
(script output: `remove button accessible name: ""`)

## Repro

`node .claude/qa/scripts/QA-200-live-4-taskform.mjs` against instance 2 on CDP :9223 (first line of output).
Nothing is saved.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
