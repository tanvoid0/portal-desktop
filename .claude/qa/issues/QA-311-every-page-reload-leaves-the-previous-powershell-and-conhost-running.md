---
id: QA-311
title: "Every page reload (header Refresh page) leaves the previous PowerShell and conhost running; they pile up under the app"
status: open
severity: minor
kind: bug
area: terminal (process lifecycle)
mode: tauri
found: 2026-12-05
---

## Use case

Click the header's "Refresh page" (or F5) while the Terminal page is open, as a user does to "unstick" a view.

## Steps

1. Terminal open on dev instance 2 (one PowerShell tab). Count the app's `powershell.exe` children (Task Manager details, or the script below).
2. Click "Refresh page" three times.

## Expected

The tab's old shell is reused or ended; the count stays the same.

## Actual

Each reload starts a new PowerShell + conhost for the tab and leaves the old pair running with its tab id gone from the page: 70 -> 71 -> 72 -> 73 after three refreshes (a QA session reached 68 PowerShell and 69 conhost children). The old shells keep running whatever was queued in them. Navigating away from /terminal and back inside the app does NOT leak (count stayed 69), so it is the page unload/reload path that never kills the tab's process. Likely related to QA-309 (new shells start slower when dozens are alive).

## Evidence

`.claude/qa/shots/QA-311-before-terminal-page-after-refresh-2.png` (the page itself looks normal; the evidence is the process count in the script output).

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-311-page-reload-leaves-old-shell-running.mjs <pid of instance 2's portal_desktop.exe>`

## Fix

<!-- coder -->

## Verification

<!-- qa-tester -->
