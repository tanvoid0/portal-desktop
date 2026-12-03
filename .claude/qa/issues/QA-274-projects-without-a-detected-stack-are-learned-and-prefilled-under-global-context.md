---
id: QA-274
title: Projects with no framework/package manager are recorded and prefilled under a shared "global" context; early path pick races entity loading
status: verified
severity: minor
kind: bug
area: projects/create (projectForm.svelte.ts)
mode: tauri
found: 2026-12-03
---

## Use case
Create a project whose stack is unknown, or pick the path quickly after opening the form.

## Steps
1. Open `/projects/create` and set the path within about 1 s of load (frameworks/PMs lists not yet loaded), directory = React + pnpm project.
2. Fill build/start/port, create.
3. Open another create form, pick any other framework-less directory.

## Expected
No stack selected means nothing to learn from (or at least not pooled with every other unknown); detection should be re-applied once the lists have loaded.

## Actual
Step 1: `matchIds` ran against empty lists, chips stay empty although the directory is React/pnpm. Submit stores a `framework` pattern `{framework:null, package_manager:null}` and a `config` pattern with context `global` (ids 73, 74). Step 3: that unrelated directory is prefilled with "pnpm run qa-build / pnpm run qa-start" and the screenshot shows the hint "From a past project with this stack" with the Frameworks/Package Managers boxes empty (there is no stack). A real user choosing a path via the dialog is slower than my script, so the race is lower risk; the pooling under `global` applies to every framework-less project.

## Evidence
`.claude/qa/shots/QA-274-before-stack-hint-with-no-stack.png`; `get_all_patterns` ids 73/74 context `global`.

## Repro
Manual per steps (script timing: skip the 3 s wait in `QA-271-form.mjs`).

## Fix
Root cause: stackless projects were recorded under context `global` and then offered as a prefill source; early path pick ran matchIds on unloaded lists. Still recorded, but applyLearnedDefaults returns early for context `global` and filters out `global`-context suggestions, so the "From a past project with this stack" hint cannot show without a stack. analyzeProject now awaits `entitiesReady` (resolved when the lists load) before matching, so an early pick gets chips.
Files: src/lib/domains/projects/state/projectForm.svelte.ts.
Checks: pnpm check, pnpm lint.

Review follow-up: removed the redundant global-context filter on suggestions; the early return for context 'global' covers it.

## Verification
2026-12-03, mode tauri. Old global patterns 73/74 still in the DB: a stackless dir (QA-proj-Z) gets no prefill and no 'From a past project with this stack' hint (`QA-274-stackless.mjs`, shot `.claude/qa/shots/QA-274-after-stackless-no-prefill.png`). Creating a stackless project still records per-field patterns under context global (ids 87/88). Entity-list race: picking the path immediately after open (EARLY=1) now gets chips React/pnpm/JavaScript and the stack's prefill. Result: fixed.
