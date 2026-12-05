---
id: QA-300
title: A dev server prints "ready on http://localhost:5187" in Run details but there is no way to open it
status: needs-decision
severity: polish
kind: ux
area: pipeline-runs/[id]
mode: tauri
found: 2026-12-04
---

## Use case

Start the dev script, then open the app it serves.

## Steps

1. Project > Start > Run > "View output".
2. Read the live output ("QA app ready on http://localhost:5187").

## Expected

Either a clickable URL or an "Open in browser" button once a URL appears (or the project's Dev Port is known).

## Actual

The URL is plain text in the output block. The page offers Stop, "Run in terminal", and two copy buttons labelled "Command" and "Output" (QA-218) but nothing to open the server. The project's Dev Port field was left empty (placeholder 5173), so the app does not know the port either.

Why needs-decision: this is a feature call (detect URLs in output vs use the Dev Port setting vs leave to the terminal), not a defect.

## Evidence

`.claude/qa/shots/QA-300-before-server-url-plain-text.png`.

## Repro

Manual, steps above.

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
