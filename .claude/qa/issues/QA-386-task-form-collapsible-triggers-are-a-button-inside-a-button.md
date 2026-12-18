---
id: QA-386
title: Task form, "Advanced Settings (optional)" and "Link Document" are a button nested inside a button
status: fixed
severity: polish
kind: a11y
area: tasks/create, tasks/[id]/edit
mode: tauri
found: 2026-12-10
---

## Use case

Open the optional section of the task form (dependencies, recurrence) by keyboard or with a screen reader.

## Steps

1. Tasks, New Task.
2. Look for the "Advanced Settings (optional)" control by role and name, or inspect the DOM.

## Expected

One button named "Advanced Settings (optional)" (and one for "Link Document").

## Actual

Two buttons carry that name: the outer collapsible trigger (`data-collapsible-trigger`, `aria-expanded`) and the `Button` placed inside it. Nested interactive elements are invalid HTML; a screen reader announces two controls, Tab can stop twice, and `getByRole('button', { name: /Advanced Settings/ })` resolves to 2 elements (strict-mode violation in Playwright). Same shape for "Link Document" (a dialog trigger wrapping a `Button`).

`src/lib/domains/tasks/components/TaskFormAdvanced.svelte` lines 38-46:

```svelte
<CollapsibleTrigger>
  <Button variant="outline" class="w-full">...Advanced Settings (optional)...</Button>
</CollapsibleTrigger>
```

Use the trigger's `child` snippet (as `TaskProjectSelect` does for `Popover.Trigger`) so the `Button` is the trigger itself, and do the same for the document dialog trigger in `TaskLinkedDocument.svelte`. This is the same class as QA-011 / QA-086.

## Evidence

Script output: `buttons named "Advanced Settings": 2 (expected 1)`, `button elements nested in a button: ['dialog-trigger > button: Link Document', 'collapsible-trigger > button: Advanced Settings (optional)']`. The first run of the QA-296 verify script failed on the strict-mode error for the same reason. Visual: no visible difference (`.claude/qa/shots/QA-296-after-task-picker-chosen.png` shows the control).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-386.mjs` (nothing is saved).

## Fix

TaskFormAdvanced and DocumentLinkSelector render the Button through the trigger child snippet, so there is one button. pnpm check clean; not seen live.

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
