---
id: QA-331
title: "New project says \"Nothing was detected in this folder\" when it did detect the stack, on a database with no entry for that stack yet"
status: fixed
severity: minor
kind: ux
area: projects/create
mode: tauri
found: 2026-12-07
---

## Use case

Add a project and see its detected stack.

## Steps

1. On a database with no Rust/cargo entries (fresh install), New Project.
2. Enter a folder with `Cargo.toml`.

## Expected

Rust and cargo shown as detected chips.

## Actual

The three pickers are empty with "Nothing was detected in this folder. Pick them yourself if you want them.", while the commands below are filled with `cargo build / run / test`. Opening the new project then fills cargo and Rust by itself. Same on the pnpm fixture (log: "Project analysis completed ... package_managers: [pnpm]" with the same message on screen).

## Evidence

`.claude/qa/shots/QA-331-before-nothing-detected-rust-folder.png`

Likely place (from code): `projectForm.svelte.ts` `matchIds` only maps detected names to entries that already exist, so `detectedChipCount` is 0.

## Repro

manual - steps above

## Fix

Fixed: the form now tracks detected names that have no list entry (`detectedUnlisted`) and says "Found X in this folder, but the lists have no entry for it yet" instead of "Nothing was detected". Unit test added. Not seen live.

## Verification

<!-- qa-tester -->
