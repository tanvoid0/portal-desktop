---
id: QA-393
title: 'Error toasts still cover and take clicks on top-right page buttons (New Task, New document, Redis New key), and a faded toast paints over Confirm at 1024x600'
status: open
severity: polish
kind: bug
area: shell/toasts
mode: browser
found: 2026-12-19
---

## Use case

An error toast is on screen (errors never auto-dismiss) and I want to press a button at the top right of the page.

## Steps

1. Cause two or three failures that raise error toasts (for example refused Redis Save or Delete).
2. Try to click `New key`, `New document` or `New Task`.

## Expected

The page's own buttons stay reachable while toasts are up. In a dialog at 1024x600 no toast paints over Confirm or Cancel.

## Actual

The toast stack sits over the top-right of the page and intercepts pointer events. At 1024x600 with a dialog open, a faded toast can still paint over the Confirm label (clicks pass through).

## Evidence

Split from QA-243 residuals 1 and 2. Shots: `.claude/qa/shots/QA-243-probe-header-button-under-toasts.png`.

## Fix

<!-- coder -->

## Verification

<!-- tester -->
