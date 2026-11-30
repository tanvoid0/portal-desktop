---
id: QA-219
title: "Adding a second project hides both inside a closed group, with no confirmation"
status: open
severity: minor
kind: ux
area: projects
mode: tauri
found: 2026-11-30
---

## Use case

Add another project and see it in the list.

## Steps

1. With one project listed, add a second from the same parent folder. Create Project.

## Expected

The new project is visible (group open) and ideally highlighted or toasted.

## Actual

The list shows only a closed row "scratchpad/eu-fixtures 2". The project I had a moment ago and the one I just made are both gone from view, and there is no toast. Only "Total 2" says it worked.

Principle: show the result of the action the user just took.

## Evidence

`.claude/qa/shots/QA-219-before-both-projects-hidden.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
