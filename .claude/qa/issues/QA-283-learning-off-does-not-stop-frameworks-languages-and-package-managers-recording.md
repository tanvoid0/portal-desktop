---
id: QA-283
title: "Learning set to Off still records from the Frameworks, Languages and Package Managers pages"
status: verified
severity: minor
kind: bug
area: settings/learning
mode: tauri
found: 2026-12-05
---

## Use case

Turn learning Off in Settings > Learning, then add an item on Settings > Frameworks, Languages or Package Managers.

## Expected

Off means nothing new is recorded. The Learning page now says so.

## Actual

Those three pages call `learnPattern` directly from their `onItemAdded` handlers. Only `patternCollector` checks the learning flag, so they record while Off. The Learning page copy is limited to "Off stops project setups and Terminal commands" to stay true.

## Evidence

Found by code reading while fixing QA-277. Not seen live.

## Repro

manual - set learning Off, add a framework on Settings > Frameworks, then look at the Learned tab on Settings > Learning. Fix direction: route those calls through the same gate as `patternCollector`, then update the Learning copy.

## Fix

Root cause: the Frameworks, Languages and Package Managers pages called `learningService.learnPattern` straight from their `onItemAdded` / `onItemsBatchAdded` handlers, so they bypassed the Learning switch. (The gate they were meant to share was itself broken: see QA-286, it cached "on" forever.) Votes on existing patterns (`suggestionEngine.recordSuggestionAccepted/Rejected`, used by New Project and by crediting a Recommended pick) bypassed it too.

Fix: one helper, `patternCollector.collectSettingsItems(kind, items)`, behind `patternCollector.canCollect()` (the single gate every collect* method now uses). The three pages are now one line each calling it (-100 lines of triplicated try/catch). Failures are logged through the scoped logger instead of `console.warn`; an ML-intensity refusal is skipped quietly as in the project-setup path. `recordSuggestionAccepted/Rejected` check the same gate, so Off records no votes either. Learning page copy ("How learning works" > "Where it is kept") now says: Off records nothing new (no project setups, nothing added in Settings, no Terminal commands) and what was already learned stays and is still used (reads are not gated: New Project prefill and the Recommended lists keep working).

Files: `src/lib/domains/learning/services/patternCollector.ts`, `.../suggestionEngine.ts`, `src/lib/domains/learning/index.ts` (exports `SettingsItem`, `SettingsItemKind`), `src/lib/domains/settings/components/{Frameworks,Languages,PackageManagers}Settings.svelte`, `LearningSettings.svelte` (copy), `patternCollector.test.ts` (new: settings items recorded when on, filed under the kinds their pages read back, nothing when off, Terminal command nothing when off, intensity refusal tolerated).
Checks: `pnpm check` 0 errors / 123 warnings (baseline 123, none from touched files); `pnpm lint` 0 errors / 3222 warnings (baseline 3222; prettier and "shadcn UI check passed"); `pnpm exec vitest run --project server` on the learning domain, settings/components/learning and tasks/utils/projectOptions: 3 files, 37 tests pass.
Not done on purpose: the Rust `learn_pattern` command does not check `ml_enabled` itself, so any non-UI caller still records; making it authoritative is a Rust change (cargo gate) and was left out. Not run against the live app (the repro scripts need an instance; none was started).
Worktree `D:/projects/portal-desktop-qa-nextD`, branch `fix/qa-283-285-286-287-learning-and-picker`, UNCOMMITTED.

## Verification

2026-12-05, mode tauri, dev instance 2 at 241516a1. Counted the "Learned (N)" / "Activity (N)" tab labels on Settings > Learning (full page load each time) around each action.

- Learning **Off** (via the switch): added `QA Framework off` on Settings > Frameworks, `QA Language off` on Languages, `QA PkgMgr off` on Package Managers (each row appeared on its page): Learned stayed (75) after each. Ran `echo` and `exit` in the Terminal (the path that records when On, see below): Learned (79 -> 79) and Activity (3 -> 3) unchanged.
- Learning **On**: the same three adds raised Learned 75 -> 76 -> 77 -> 78, each row reading "You added the QA ... framework / language / package manager". A Terminal `echo` + `exit` recorded `You ran "exit"` (Activity +1; Learned 78 -> 79). So the Off result is the gate, not a path that never fires.
- Level **Light** (On): adding `QA Framework light` left Learned unchanged (79 -> 79), which matches the Light copy ("the frameworks, languages and package managers you add are not remembered").
- Fixtures: the `QA ...` items were created on instance 2 only (its data dir is deleted in teardown); no real record touched.

Not covered: the batch-add (Suggested tab) path, New Project setup recording, suggestion accept/reject votes. New issues found around this: QA-305 (Terminal learning only records the last command at shell exit), QA-304, QA-306 (Terminal). QA-302 and QA-303 were already filed.

Result: verified.
