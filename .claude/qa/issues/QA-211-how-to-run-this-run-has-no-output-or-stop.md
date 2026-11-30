---
id: QA-211
title: "\"How to run this\" Run gives no output, no URL and no Stop, and forgets the run when you leave the page"
status: open
severity: major
kind: ux
area: projects/[id] (Overview)
mode: tauri
found: 2026-11-30
---

## Use case

Press Start to run my app, then open it in a browser, then stop it.

## Steps

1. Dev script that prints a "listening on http://localhost:..." line and stays up.
2. Project > Overview > How to run this > Start > Run.
3. Look for the address, the log and a way to stop it.
4. Go to another page and come back, press Run on Start again.

## Expected

The Start row shows running, a Stop button and a way to the live output, and still does after navigating away and back.

## Actual

A spinner on Run and all three Run buttons greyed for as long as the server runs. The printed address is nowhere on this page, the row has no Stop and no link to the run. After leaving and returning the buttons are enabled again, and a second Run starts a second copy of the same server (two `npm run dev` rows overlapping in Action Runs; the top bar showed "+1").

Principle: visibility of system status; the control that starts something should show and stop it.

## Evidence

`.claude/qa/shots/QA-211-before-start-running-no-output.png`, `.claude/qa/shots/QA-211-before-second-copy-plus-one.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
