---
id: QA-225
title: "Task \"Edit\" and \"Edit Task\" open two different editors with different fields"
status: open
severity: minor
kind: ux
area: tasks/[id]
mode: tauri
found: 2026-11-30
---

## Use case

Change a task I just created (add a tag or an estimate).

## Steps

1. Open a task. Click Edit (top right). Cancel. Click Edit Task (Quick Actions).

## Expected

One editor.

## Actual

Edit turns the page into an inline form with Title, Description, Status, Priority, Type (free text) and Due Date only. Edit Task opens `/tasks/<id>/edit` with Type as a dropdown plus Estimated and Actual time, Tags, Assignee, Linked Document and Advanced Settings. After using Edit I concluded tags could not be changed.

Principle: same name and icon, same behaviour.

## Evidence

`.claude/qa/shots/QA-225-before-inline-edit-fewer-fields.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
