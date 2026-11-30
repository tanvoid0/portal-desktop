---
id: QA-223
title: "\"Review changes with AI after a sync\" was already on and does not say what is sent where"
status: needs-decision
severity: minor
kind: ux
area: projects/sync
mode: tauri
found: 2026-11-30
---

## Use case

Sync my repos without sending code anywhere I did not choose.

## Steps

1. Projects > Sync, Projects tab, first visit in this session.

## Expected

Off until chosen, or a line naming the provider and what it receives.

## Actual

The switch was on though I had never touched it, with no helper text. I would not press Sync without knowing whether my diffs go to a cloud model. Not verified: what the review actually sends, and whether another session had turned it on.

Needs-decision: the default is a product call.

Principle: consent and predictability for outbound data.

## Evidence

`.claude/qa/shots/QA-223-before-ai-review-on.png`

## Repro

Manual, steps above (found as a first-time user; dev app on :9222, no reload).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

<!-- qa-tester: date, mode, what was rerun, result -->
