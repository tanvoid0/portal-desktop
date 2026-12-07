---
id: QA-302
title: "Settings > Learning > Learned: languages you add today are filed under 'Project setup'; only old rows appear under 'Languages'"
status: verified
severity: minor
kind: ux
area: settings/learning
mode: tauri
found: 2026-12-05
---

## Use case

Filter the Learned list by Languages to see which languages Portal remembers.

## Steps

1. Settings > Languages, add a language (or a package manager).
2. Settings > Learning > Learned, filter by "Languages".

## Expected

The language you just added is listed under "Languages".

## Actual

Items added in Settings are stored as kind `config` and show under "Project setup". Only the 11 older legacy rows of kind `language` appear under "Languages" (QA-285 made those readable). Package managers added in Settings also land under "Project setup".

## Evidence

Found in review of the QA-283/285/286/287 commit by code reading; not seen live.

## Repro

manual - steps above. Fix direction: derive the filter group from what a row describes (language, package manager, framework), not only from the stored kind.

## Fix

Root cause: the Learned filter and row tag came from the stored `pattern_type`, and Settings files added languages and package managers as `config`.

- New `patternGroup()` in `describe.ts` derives the group from what the row describes: a settings-added language or package manager (has a `category`, no `field`) is "Languages" / "Package managers"; older `language` rows join the same "Languages" entry. Project-setup rows stay under "Project setup". The filter and the row tag both use it. Stored data is unchanged.

Files: `src/lib/domains/settings/components/learning/{describe.ts,describe.test.ts,LearningPatternsTab.svelte}`.

Checks: vitest `describe.test.ts` (new `patternGroup` cases), `pnpm check`, eslint and prettier on the touched files.

## Verification

2026-12-07, mode tauri, instance 2, build C:\build\qa-live-20261207. Added through the Settings pages:
languages by the dialog (category left empty, saved as Custom), by a Suggested tile (TypeScript) and by
"Add All" (C, C++); package managers by the dialog (qa-pm-302), a Suggested tile (npm) and "Add All" (nuget,
dotnet). All stored as kind `config` (read in the DB). Also seeded one older `language` row with
`/rpc/learn_pattern`.
Settings > Learning > Learned, kind filter options: All kinds, Project setup, Languages, Package managers,
Terminal commands, Frameworks (one "Languages" entry). "Languages" lists all 5 rows (4 added + the old one),
"Package managers" all 4, each row tagged with the same name. "Project setup" holds only the 3 saved-project
rows. Result: pass. Shots: `.claude/qa/shots/QA-302-after-filter-options.png`, `.claude/qa/shots/QA-302-after-filter-languages.png`,
`.claude/qa/shots/QA-302-after-filter-package-managers.png`.
