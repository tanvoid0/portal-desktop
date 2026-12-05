---
id: QA-285
title: "Settings > Learning > Learned: the 11 'language' rows read just \"Language\" with a lowercase tag; the language name is only in Show raw"
status: verified
severity: minor
kind: copy
area: settings/learning
mode: tauri
found: 2026-12-05
---

## Use case

Read what Portal has learned (the point of QA-277): every row should say what it remembered, in words.

## Steps

1. Settings > Learning, scroll to "What Portal has learned" (Learned tab).
2. Open the kind filter: the last option is "language" (lowercase), the others are "Terminal commands", "Frameworks", "Project setup".
3. Pick it. Read the 11 rows.

## Expected

"You added the Ruby language" (the same shape as "You added the Rust framework"), a title-cased tag "Languages", and the filter option spelled like the others.

## Actual

Each row's headline is the bare word "Language", under a lowercase pill "language", with "Recorded only: not used for suggestions yet". Which language it is (Ruby, PHP, C#, ...) only appears after "Show raw" (`{ "category": "Backend", "language": "Ruby" }`). So 11 of the 71 rows are exactly the "raw internal kind, meaning hidden" problem QA-277 set out to remove; the Frameworks rows next to them read fine. Also "Recorded only: not used for suggestions yet" is slightly off for languages: the card at the top says the Languages settings page uses them under Recommended (as it does for frameworks), so the row should probably say "Used for: Ranks the Recommended list on Settings > Languages". Where: `src/lib/domains/settings/components/learning/describe.ts` has a `data.language` branch ("You added the X language", used by `describeFramework`/`describeConfig`), but `describePattern`'s `switch (pattern.pattern_type)` has no `case 'language'`, so these rows hit the `default` (`titleize(pattern_type)` = "Language"); the kind pill and filter option print `pattern_type` raw.

## Evidence

`.claude/qa/shots/QA-277-before-language-rows-read-just-language.png`, `.claude/qa/shots/QA-277-after-kind-language-rows.png`.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-277-language-rows.mjs` (data: the owner's copied learned patterns in instance 2; any instance whose Languages settings page was used has them).

## Fix

Root cause: `describePattern` switched on `pattern_type` with no `language` case, so those rows hit the default (`titleize(kind)` = "Language"), and the row tag and the filter option printed `pattern_type` raw because `LearningPatternsTab` only had labels for five kinds.

Fix: `describe.ts` gains `describeLanguage` ("You added the Ruby language", "Category: backend", "A language was added" if the name is missing) and an exported `kindLabel()` (adds `language: 'Languages'`, and title-cases any kind it has no name for instead of printing it raw); `LearningPatternsTab` uses it for the tag and the filter. A language row keeps "Recorded only: not used for suggestions yet" on purpose: the Languages page reads back `config` patterns only (`get_by_type_and_context` matches the kind exactly), so a row filed under its own `language` kind is genuinely not used; claiming "Ranks the Recommended list" would be false. Current versions file languages added in Settings as `config` rows, which already read correctly.
QA-277 verification notes, same pass: (1) the level copy now explains the two terms: Light "workflows (commands you run in a row)", Deep "code patterns (habits in your code)", with the long descriptions saying plainly that nothing records workflows or code patterns yet (`collectWorkflowPattern` has no caller; nothing writes `code`), so Light behaves like Fast and Deep like Medium today; (2) "High confidence (100%)" is no longer shown on rows nothing reads back (Terminal commands, language rows, unknown settings): confidence only moves through kept/changed votes on suggestions, which those rows never get, so it was always the 100% default. Rows that are suggested (project setup, frameworks, package managers) keep it.

Files: `src/lib/domains/settings/components/learning/{describe.ts,describe.test.ts,intensity.ts,LearningPatternsTab.svelte}` (also const for the `$props()` destructure there, prefer-const).
Checks: `pnpm check` 0 errors / 123 warnings (baseline 123, none from touched files); `pnpm lint` 0 errors / 3222 warnings (baseline 3222; prettier and "shadcn UI check passed"); `pnpm exec vitest run --project server` on the learning domain, settings/components/learning and tasks/utils/projectOptions: 3 files, 37 tests pass.
Not run against the live app (the repro scripts need an instance; none was started). describe.test.ts covers the language row, a nameless language row, the config-filed language row and `kindLabel`.
Worktree `D:/projects/portal-desktop-qa-nextD`, branch `fix/qa-283-285-286-287-learning-and-picker`, UNCOMMITTED.

## Verification

2026-12-05, mode tauri, dev instance 2 at 241516a1.

- Learned tab, kind filter options: All kinds, Terminal commands, Project setup, Frameworks, **Languages** (title-cased like the others). Filtering by Languages lists 11 rows reading "You added the Ruby language", PHP, C#, Java, Go, Rust, Python, CSS, HTML, TypeScript, JavaScript, each under a "Languages" tag with "Category: backend/web". Shot `QA-285-after-kind-languages-filter.png`.
- No "High confidence (100%)" on the Terminal-command rows (4 shown, filter `QA-285-after-kind-terminal-commands-filter.png`) nor on the language rows; project setup, framework and package-manager rows keep it.
- Level copy, read as a first-time user: Light = "Remembers Terminal commands and workflows (commands you run in a row)", description "A workflow is a series of Terminal commands you run in a row. Nothing records workflows yet, so Light behaves like Fast today. New project setups and the frameworks, languages and package managers you add are not remembered..."; Deep = "Everything Medium does, plus code patterns (habits in your code)", description "...A code pattern is a habit Portal would spot in the code you write. Nothing records code patterns yet, so Deep behaves like Medium today." Clear, defines both terms, and honest about what is not built. Checked true in the app: at Light an added framework is not remembered (see QA-283). One caveat outside this issue: "Remembers Terminal commands" at Fast/Light is only true for the last command before the shell exits (QA-305). Level restored to Medium.
- Still open from review, not this issue: QA-302 (languages added today are filed under "Project setup", only the 11 old rows under "Languages").

Shots: `QA-285-after-level-options-open.png`, `QA-285-after-level-light-copy.png`, `QA-285-after-level-deep-copy.png`, the two above.

Result: verified.
