---
id: QA-286
title: "Settings > Learning: the Learning switch cannot turn learning off (it flips, says 'Learning turned on' and keeps recording)"
status: verified
severity: major
kind: bug
area: settings/learning
mode: tauri
found: 2026-12-05
---

## Use case

I read "Turn learning off below to stop it recording your project setups and Terminal commands" (How learning works card) and want to switch learning off.

## Steps

1. Open Settings > Learning. Status card: Learning "On", switch on.
2. Click the switch.
3. Read the toast and the status badge, reload the page.

## Expected

Switch off, badge "Off", toast "Learning turned off", Level select disabled, still off after reload; the backend `get_ml_enabled` returns false.

## Actual

The switch slides to off, but the badge stays "On", the toast says "Learning turned on", the Level select stays enabled, and the backend still has learning enabled (`get_ml_enabled` = true before and after the click). After a reload it is on again. The only way the switch ever changes the setting is not at all: turning learning off is impossible from the UI, so the copy that tells the user to do it is a dead end, and the control lies about its state (switch off, badge On).

Cause (in the code, seen while reproducing): `LearningSettings.svelte` renders `<Switch checked={mlEnabled} onCheckedChange={handleToggleEnabled} />` (one-way `checked`), and `handleToggleEnabled()` ignores the new value it is given and sends the unchanged `mlEnabled` (`learningService.setMLEnabled(mlEnabled)`), then toasts from the same stale variable. It should take the new value (`onCheckedChange={(v) => ...}` or `bind:checked`) and send that. Pre-existing (the QA-277 change only reworded the toast), but it is the control the QA-277 copy points at, and the whole "learning off" behaviour (QA-283) cannot be exercised through the UI until it works.

## Evidence

`.claude/qa/shots/QA-286-before-switch-off-toast-says-on.png`, `.claude/qa/shots/QA-286-before-switch-off-toast-says-on-2.png`, `.claude/qa/shots/QA-277-after-learning-off.png` (same state, switch visibly off, badge On, toast "Learning turned on").

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-286-learning-switch-cannot-turn-off.mjs` (prints backend value, switch state, badge and toast before and after the click). Needs an instance with the rpc on :18422; set `PORTAL_RPC_PORT` for another instance.

## Fix

Root cause: `LearningSettings.svelte` rendered `<Switch checked={mlEnabled} onCheckedChange={handleToggleEnabled} />` (one-way) and the handler ignored the value it was given: it saved the unchanged `mlEnabled` and toasted from it, so the switch moved locally while the badge, the toast and the backend stayed on. Second cause behind "Off" never taking effect: `patternCollector` cached `mlEnabled = true` and only re-read the saved flag when that cache was already false, so it could never learn that learning was off (not even after a restart).

Fix: the switch is now `bind:checked={mlEnabled}` and `handleToggleEnabled(next: boolean)` saves `next` through `learningService.setMLEnabled`, toasts "Learning turned on/off" from `next`, and on a failed save reverts `mlEnabled` (switch, badge and the Level select follow), shows an error toast with the reason and logs through the scoped `logger`. The switch is disabled while the save runs. `PatternCollector.canCollect()` now reads the saved flag on every collection instead of trusting the cache.

Files: `src/lib/domains/settings/components/LearningSettings.svelte`, `src/lib/domains/learning/services/patternCollector.ts`, `src/lib/domains/learning/services/patternCollector.test.ts` (new: a flag switched off after being on is noticed).
Checks: `pnpm check` 0 errors / 123 warnings (baseline 123, none from touched files); `pnpm lint` 0 errors / 3222 warnings (baseline 3222; prettier and "shadcn UI check passed"); `pnpm exec vitest run --project server` on the learning domain, settings/components/learning and tasks/utils/projectOptions: 3 files, 37 tests pass.
Also fixes: QA-283 (same gate). Not run against the live app (the repro scripts need an instance; none was started). Rerun `QA-286-learning-switch-cannot-turn-off.mjs`; also check that toggling Off then On again persists across a reload.
Worktree `D:/projects/portal-desktop-qa-nextD`, branch `fix/qa-283-285-286-287-learning-and-picker`, UNCOMMITTED.

## Verification

2026-12-05, mode tauri, throwaway dev instance 2 (CDP :9223, rpc :18422) serving main at 241516a1 (page reloaded; new "How learning works" copy confirmed live).

- Learning On, switch clicked: badge **Off**, toast "Learning turned off", switch off, Level select disabled, `get_ml_enabled` = false; after a reload still Off (backend false). Clicked again: toast "Learning turned on", badge On, Level enabled, backend true, still On after reload. Intensity stayed medium throughout.
- `CDP_PORT=9223 node .claude/qa/scripts/QA-286-learning-switch-cannot-turn-off.mjs`: before backend true / switch true / badge On; after click backend false / switch false / badge Off, toast "Learning turned off", "ok: learning is off" (the script restores On itself). I changed the script to name its screenshot by outcome (`...-after-switch-off-script-rerun` instead of the old "before" name).
- Failed save (set_ml_enabled blocked with a 500 through a Playwright route): switch and badge stay On, toast "Could not turn learning off", errors logged in the console (LearningService, LearningSettings, ToastStore); backend unchanged.
- Unreadable flag (get_ml_enabled blocked with a 500 the same way, invoke itself cannot be patched in the page): badge **Unknown**, switch and Level disabled, alert "Could not read the learning setting, so Portal records nothing until it can." with a "Try again" button, error toast with the reason, backend untouched. Try again while still blocked stays Unknown; after unblocking, Try again returns to On with the switch enabled.
- Left at learning On, Medium.

Shots: `QA-286-after-switch-off-badge-off.png`, `QA-286-after-switch-off-reload-keeps-off.png`, `QA-286-after-switch-on-badge-on.png`, `QA-286-after-switch-off-script-rerun.png`, `QA-286-after-failed-save-switch-reverts.png`, `QA-286-after-unknown-state-flag-unreadable-2.png`, `QA-286-after-unknown-state-recovered-after-try-again-2.png` (`QA-286-after-unknown-state-flag-unreadable.png` is a misfire where my in-page patch did not take: ignore it).

Result: verified.
