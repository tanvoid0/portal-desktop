---
id: QA-224
title: "There is no on-screen way to put a task in a project"
status: open
severity: major
kind: ux
area: tasks
mode: tauri
found: 2026-11-30
---

## Use case

Plan work for my project on the board.

## Steps

1. With two projects added, Tasks > New Task. Look for Project, also under Advanced Settings.
2. After creating, check Edit, Edit Task, the card right-click menu and Multi-Select.

## Expected

A Project picker on create and edit, and "Move to project" on a card.

## Actual

No project field anywhere. Card menu: Open, Set status, Create subtask, Copy ID, Open in Coder, Run agent here, Edit, Delete. Bulk bar: Select All, Clear, Delete. Every task lands in "No project", and the left rail never lists my projects, so the board's main way of organising work is unreachable by hand.

Principle: if the layout is organised by something, the user must be able to set it.

## Evidence

`.claude/qa/shots/QA-224-before-no-project-field.png`, `.claude/qa/shots/QA-224-before-no-project-in-advanced.png`, `.claude/qa/shots/QA-224-before-task-lands-in-no-project.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
