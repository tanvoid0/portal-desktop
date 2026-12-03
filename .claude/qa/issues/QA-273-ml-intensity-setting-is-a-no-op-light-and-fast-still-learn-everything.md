---
id: QA-273
title: ML intensity setting has no effect: every command builds LearningService::with_default(), so Light/Fast still learn config patterns and the "learning is off" path is unreachable
status: verified
severity: major
kind: bug
area: learning / settings (src-tauri/src/domains/learning/commands.rs)
mode: tauri
found: 2026-12-03
---

## Use case
Owner sets ML intensity to Light or Fast to limit learning (UI says "Light - Limited analysis", "Fast - Minimal learning, basic patterns only") and expects project setups not to be recorded, with clear messaging that learning is off for config patterns.

## Steps
1. `/settings/learning`, set Intensity Level to Light (UI toast confirms; `get_ml_intensity` returns "light").
2. Create a project (express + pnpm, changed build command), or call RPC `learn_pattern` with `patternType:"config"`.

## Expected
Config pattern refused with "Pattern type not analyzed at current intensity level" (Light allows only command/workflow, Fast only command); the form surfaces "learning is off for config patterns" with a link to the setting.

## Actual
Pattern accepted and stored (RPC returned id 84; project create stored id 83 with `pnpm run light-change`). Cause: each command in `commands.rs` (`learn_pattern`, `get_suggestions`, `record_pattern_outcome`, ...) does `LearningService::with_default()`; `set_ml_intensity` only saves a preference that nothing feeds into `MLIntensityManager`, so the gate in `learning_service.rs:68` always sees default Medium. Consequence: the intensity control does nothing for gating, and the frontend `tryLearn` skip handling (`patternCollector.ts`, debug-log only, no user-visible message and no route to the setting) can never be exercised. Even once the gate works, that skip is silent to the user (log.debug), which the no-silent-failures rule wants shown.

## Evidence
`.claude/qa/shots/QA-273-before-intensity-light-still-learns.png` (settings page; set to Light via script). Instance-2 intensity restored to Medium afterwards.

## Repro
`CDP_PORT=9223 node .claude/qa/scripts/QA-271-settings.mjs Light`, then `curl -X POST http://127.0.0.1:18421/rpc/learn_pattern -H 'content-type: application/json' -d '{"patternType":"config","patternData":{"qa":"x"},"context":"qa_probe"}'` returns an id instead of an error. Restore with `QA-271-settings.mjs Medium`.

## Fix
Root cause: every learning command built `LearningService::with_default()` (Medium), so the saved `ml_intensity` preference never reached `MLIntensityManager`. Fix: new `LearningService::with_saved_intensity(&db)` reads the `ml_intensity`/`global` preference (same row `set_ml_intensity`/`get_ml_intensity` use), falling back to Medium on missing/unreadable; only `learn_pattern` (the only gated command) uses it. `record_pattern_outcome` and `get_suggestions` stay on `with_default()` on purpose: neither gates, and the saved intensity would only shrink the get_suggestions candidate cap (10/25 vs 50), silently truncating existing suggestions. Refusal text unchanged ("Pattern type not analyzed at current intensity level"), with a comment that the UI matches on it. No RPC param/return changes. No MCP impact (portal.js calls none of these).
Files: src-tauri/portal-core/src/domains/learning/services/learning_service.rs (+2 unit tests), src-tauri/src/domains/learning/commands.rs.
Checks: portal-core `cargo check`, `cargo test --lib learning_service` (2 pass); src-tauri `cargo check --all-targets` (see report). Not re-verified live (dev daemon not rebuilt).
Not covered: the frontend silent-skip messaging (other coder); AutonomyService still uses `with_default()` for its own learn_pattern calls (internal, not a user command), left as-is (no live caller).

Frontend follow-up (reopen): learningService.learnPattern now recognises the intensity refusal (exact text "not analyzed at current intensity", exported `isIntensitySkip`) and logs it at debug instead of error; any other failure still logs error. patternCollector.tryLearn returns whether a write was skipped, and collectProjectSetupPattern shows one toast per submit ("Learning is off for project setups at the current ML intensity", action "Open settings" -> /settings/learning) however many of the writes were refused. Project creation is unaffected (learning is best-effort, errors already swallowed).
Files: src/lib/domains/learning/services/learningService.ts, patternCollector.ts. Checks: pnpm check 0 errors/120 warnings, eslint + prettier clean on both. Not exercised live at Light by me.

2026-12-03, mode tauri. Backend half verified: at Light, RPC learn_pattern config returns {"error":"Pattern type not analyzed at current intensity level"}; command and workflow still return ids (85, 86); get_suggestions config at Light returns the full set (33 for null context, not capped at 25). Medium restored. STILL FAILING, the frontend half: creating a project at Light shows no message about learning being off for config patterns and no route to the setting. `QA-273-light.mjs` polls the page for 'learning|intensity|skipp' text for about 4 s after submit: nothing. Also each skipped write logs an ERROR (`[ERROR][LearningService] Failed to learn pattern Pattern type not analyzed at current intensity level`, 5 per create) because learningService.learnPattern logs error before throwing, so tryLearn's log.debug never applies and the log reads as failures. Expected: a user-visible notice (toast or inline on the create form), e.g. 'Learning is off for config patterns at Light intensity', with a link to /settings/learning, once per submit, and no error-level log for the intended skip. Shot: `.claude/qa/shots/QA-273-after-light-create-feedback.png`.

### Re-verification 2026-12-03 (round 2)

Mode tauri (CDP 9223, daemon 18421). Intensity set to Light, then three creates (`QA-273-light.mjs`, E10/E11/E12). Results:
- The project is created at Light (E10 present via `get_all_projects`); no console errors at all, so the five `[ERROR][LearningService] Failed to learn pattern ...` lines are gone.
- Exactly one toast per submit (max 1 matching the title over 6 s polling, despite 5 refused field writes): "Learning is off for project setups at the current ML intensity", body "This project was saved, but its setup was not remembered. Raise the intensity to Medium or higher in Learning settings.", action "Open settings".
- Clicking "Open settings" navigates to `/settings/learning`.
- Shot: `.claude/qa/shots/QA-273-after-light-toast.png`.
- Code read: other `learn_pattern` failures still take the `log.error` branch in `learningService.learnPattern` (not provoked live).
- Medium restored (`get_ml_intensity` returns "medium").
- Polish, not filed: toast title lines are tightly leaded and the toast says "current ML intensity" rather than naming the level (acceptable per coordinator).
