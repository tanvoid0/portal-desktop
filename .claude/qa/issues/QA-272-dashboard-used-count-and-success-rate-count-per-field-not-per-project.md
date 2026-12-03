---
id: QA-272
title: Learning dashboard "Used N times / success %" counts one vote per prefilled field, so numbers overstate use and a single edit dents the whole pattern
status: verified
severity: major
kind: bug
area: learning dashboard (/settings/learning), projectForm.svelte.ts reportLearnedFills
mode: tauri
found: 2026-12-03
---

## Use case
Owner reads `/settings/learning` to see which learned setups are used and how reliable they are.

## Steps
1. Create E1 (express+pnpm) with build `pnpm build`, start `pnpm start`, port 8080.
2. Create E2 with same stack, keep all three prefilled values.
3. Create E3 with same stack, change only the build command.
4. Open `/settings/learning`, Patterns list.

## Expected
Pattern for `fw_express_pm_pnpm` read as used by 2 later projects (one kept it, one edited it) or equivalent; success reflecting 1 accept / 1 partial reject.

## Actual
`reportLearnedFills` calls accept/reject once **per field** on the same `patternId`. Result: "Used 8 times, 88% success" after 3 creates (then 11 / 82% after a fourth); the per-pattern frequency grows 3 per project, and one changed field out of three counts as a rejection of the whole setup while the other two count as accepts. The edited setup becomes a separate pattern ("pnpm run changed", Used 1) that can never outrank the 8x one in `success_rate*frequency`, however often the owner overrides the build command. Dashboard figures misread as "this was used 11 times". (Known frequency==1 defect in INSTINCT_LIFECYCLE_PLAN is separate; this is the added per-field multiplier.) Also minor copy: "Used 1 times".

## Evidence
`.claude/qa/shots/QA-272-before-dashboard-used-count.png`; RPC `get_all_patterns` id 78: frequency 8, success_rate 0.875 after 3 creates.

## Repro
`QA-271-form.mjs` (3 runs, see script header) then read `/settings/learning`.

## Fix
Root cause: one whole-setup config pattern received an accept/reject per prefilled field. recordSetup now writes one `config` pattern per field (`{field, value}`) under the same fw_<x>_pm_<y> context; prefill picks the best pattern independently per field; one vote per field-pattern per submit (no multiplier). Old whole-setup blobs are still read (fieldValue handles both shapes) and still get votes, on the field that came from them (up to one per field if all three came from the same blob). Only the new shape is written. "Used 1 times" now "Used 1 time".
Files: src/lib/domains/projects/state/projectForm.svelte.ts, src/lib/domains/learning/services/patternCollector.ts, src/lib/domains/settings/components/learning/LearningPatternsTab.svelte (the copy lives there, not LearningDashboard).
Checks: pnpm check, pnpm lint.

Review follow-up: votes are deduped per pattern id (a legacy blob counts as kept only if every field taken from it survived), so the multiplier is gone for blobs too. Prefill ranks per-field patterns ahead of blobs, because a new pattern sits at frequency 1 (learn_pattern early return) and would otherwise never outrank a blob. recordSetup also writes {field:'package_manager', value, package_manager} so the Package Managers 'Recommended' list keeps getting fed.

## Verification
2026-12-03, mode tauri. Fresh stack Fastify+pnpm, three creates (keep all in the 2nd, change only build in the 3rd): separate per-field patterns, only build_command 'pnpm fbuild' carries the reject (sr 0.75); start and port stay 1.0; the edited build forks a new pattern. Legacy blob (Express+pnpm, id 78): a create that changed build while taking 3 fields from the blob gave ONE vote (f13 to f14, sr 0.692 to 0.643). Per-field patterns beat the blob: next create got 'pnpm per-field-build' (f1) over blob 78 (f14, 'pnpm build'). Dashboard says 'Used 1 time' (0 'Used 1 times', 90 'Used 1 time'). After shot: `.claude/qa/shots/QA-272-after-dashboard-per-field.png`. Note, not reopened: frequency still moves by more than one per vote on patterns already above 1 (Fastify start_command 'Used 5 times' after 3 projects) because recordSetup's learn_pattern on an existing row increments when frequency != 1; this is the deferred learn_pattern frequency behaviour (INSTINCT_LIFECYCLE_PLAN), not the per-field multiplier.
