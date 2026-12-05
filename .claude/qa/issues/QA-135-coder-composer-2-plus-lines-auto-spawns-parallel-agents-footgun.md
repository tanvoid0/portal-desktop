---
id: QA-135
title: "AI > Code: composer silently fans out into parallel agents when the prompt has 2+ lines — a normal multi-line paste/prompt triggers multi-agent spawn with no confirmation"
status: verified
severity: minor
kind: enhancement
area: ai/coder
mode: tauri
found: 2026-11-11
---

## Use case

A developer writes or pastes a multi-line prompt (a task with a couple of sentences on
separate lines, a pasted checklist) and expects one agent to work the task.

## Steps

1. `/ai/coder`, New session. Note the composer placeholder: "Ask the coder… (2+ lines
   auto-spawns parallel agents)".
2. Enter a prompt with 2+ lines and send.

## Expected

A multi-line prompt runs as one task; multi-agent fan-out is an explicit choice.

## Actual

- Any prompt with 2+ lines **auto-spawns one parallel agent per line** (multitask), with no
  confirmation. A normal multi-line paste or a task written across lines silently becomes N
  parallel agents. (In this trial I had to deliberately collapse the whole build request into
  a single line to avoid it.)

## Why it matters

Easy to trigger by accident; fanning out an unintended number of agents is costly and
confusing, and the trigger (a newline) is one every editor inserts naturally.

## Suggested fix

Make multi-agent fan-out explicit — a mode toggle or a "Run N tasks in parallel?" confirm
when 2+ lines are detected — rather than inferring it from the presence of a newline.

## Fix

Core footgun fixed by `8114329f`: `coderSession.svelte.ts` `looksLikeMultitaskInput` (`:1030-1039`)
now fans out on lines only when `agentMode === 'multitask'`, `multitaskMode` is set, or the thread
is a coordinator (default `agentMode` is `auto`, `:247`), and the empty-state placeholder
(`CoderPanel.svelte:734-738`) only advertises it in those modes. A plain multi-line prompt now
runs as one task.

Residual closed here: while a run was active, `CoderComposer.svelte` still showed "Queue
follow-up… (2+ lines spawns parallel agents)" in every mode. It now shows that hint only when
`agentMode === 'multitask'` (the condition the idle placeholder already uses) and a plain "Queue
follow-up…" otherwise.

Not built: the "Run N tasks in parallel?" confirm. Fan-out is now an explicit mode choice instead.
2+ GitHub issue URLs still fan out in any mode, by design (`:1031`). A coordinator thread in a
non-multitask agent mode still fans out on lines without the hint (the composer only receives
`agentMode`).

Checks: `pnpm vitest run src/lib/domains/coder` 14/14, `pnpm check` 0 errors, `pnpm lint` exit 0.
To verify (tauri): in Auto mode start a session and send a 2-line prompt: one agent runs, and
while it runs the composer placeholder is "Queue follow-up…" with no parallel-agents hint. Switch
the agent mode to Multitask: while running, the placeholder gains "(2+ lines spawns parallel
agents)".

## Verification

2026-11-30, mode: tauri (dev app on :9222, HEAD cf239d9). Partly tested, left `fixed`: no prompt may be sent in this sweep. Without sending (`QA-135-verify.mjs`): in the live app `looksLikeMultitaskInput` is false for 2-3 line text in Auto and Ask, true in Multitask; the placeholder mentions lines only in Multitask. Coder unit tests pass. Not tested: an actual send, and the while-running placeholder.

## Verification (2026-12-04)

2026-12-04, mode: tauri (throwaway dev instance 2, main d5b9f70). Nothing was sent. `QA-135-verify.mjs` again shows Auto = no fan-out, and the Multitask placeholder, but its mode cycle ends `multitask:twoLines=true | ask:twoLines=true | auto:twoLines=true`: after visiting Multitask, Ask and Auto still fan out 2 lines.

Reopened. Repro: `CDP_PORT=9223 node .claude/qa/scripts/QA-135-sticky-multitask.mjs`. On a New session (no thread yet) press Shift+Tab to Multitask then back to Auto:
`fresh {mode:auto, multitaskMode:false, fanOut:false}` -> `multitask {multitaskMode:true}` -> `back->auto {mode:auto, thread:null, multitaskMode:true, twoLinesFansOut:true}`. The Auto placeholder then reads "Ask the coder... (one task per line runs parallel agents)", so a plain multi-line prompt in Auto runs as N agents again, which is the original footgun.

Cause (read): `coderSession.changeAgentMode` (`coderSession.svelte.ts:~931`) only calls `setMultitaskMode(false)` when `this.thread?.thread_kind === 'coordinator'`. With no thread, `setMultitaskMode(true)` has set the session-level `this.multitaskMode = true` and nothing ever clears it, and `looksLikeMultitaskInput` (`:644`) trusts that flag. Fix direction: leaving Multitask should clear `this.multitaskMode` whether or not a thread exists. The same sticky state shows in the Ask mode result.

Shot: `.claude/qa/shots/QA-135-after-auto-mode-after-multitask-visit.png`. Also seen on /ai/coder in this run: console `Svelte error: each_key_duplicate` from `ProjectWorkspaceList.svelte` (duplicate keys at indexes 3 and 4, probably duplicate workspace rows in the copied data; not filed, see report).

## Fix (reopen, 2026-12-04)

Root cause: `coderSession.svelte.ts` `changeAgentMode` (`:930-939`) cleared the session flag only through `setMultitaskMode(false)` when `thread_kind === 'coordinator'`; with no thread (New session) `setMultitaskMode(true)` had set `this.multitaskMode = true` and nothing cleared it, and `looksLikeMultitaskInput` (`:640`) trusts that flag. Fix: new `else` branch in `changeAgentMode` sets `this.multitaskMode = false` when leaving Multitask without a coordinator thread. Multitask mode itself is unchanged. Only file changed: `src/lib/domains/coder/state/coderSession.svelte.ts` (+3), uncommitted in worktree D:/projects/portal-desktop-qa-multitask (branch fix/qa-135-multitask-reset). Checks: `pnpm check` 0 errors/120 warnings, `vitest run src/lib/domains/coder` 30/30, prettier and eslint clean on the file. No new unit test (coderSession is a runtime singleton with no harness). Not run live: rerun `QA-135-sticky-multitask.mjs` on a build of the branch.

## Verification (2026-12-04, integration build)

2026-12-04, mode: tauri (throwaway dev instance 2 built from the integration tree, eight QA fixes merged; CDP 9223, vite 1420, daemon 18422). Recorded by the manager from the tester session's report.

Reran `CDP_PORT=9223 node .claude/qa/scripts/QA-135-sticky-multitask.mjs`: fresh `{auto, multitaskMode:false, fanOut:false}` -> Multitask `{multitaskMode:true, fanOut:true}` -> back to Auto via Shift+Tab `{auto, multitaskMode:false, twoLinesFansOut:false}`. Placeholders: Auto "Ask the coder...", Multitask "One task per line (2+ lines), or paste 2+ GitHub issue URLs...", Auto again "Ask the coder..." with no fan-out hint. Nothing was sent. Shot: `QA-135-after-auto-placeholder.png`. Console showed `each_key_duplicate` from ProjectWorkspaceList, filed as QA-280.
