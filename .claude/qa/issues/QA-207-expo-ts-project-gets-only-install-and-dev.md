---
id: QA-207
title: An Expo + TypeScript project gets only Install and Dev - no Typecheck, Lint, Build or CI (rest of QA-128)
status: verified
severity: minor
kind: bug
area: projects/actions
mode: tauri
found: 2026-11-30
---

## Use case

Run checks on a fresh Expo app from Actions.

## Steps

1. Folder with `package.json` (`expo` dependency; scripts start/android/ios/web), `app.json`,
   `tsconfig.json`. Create a project on it.
2. Open Actions.

## Expected

Per QA-128: `expo lint`, `expo export`, a Typecheck (`tsc --noEmit`), and a CI workflow that can pass.

## Actual

Only "Install Dependencies" and "Dev Server". Detection says framework "React", language
TypeScript, so `isExpoLike` and `isTypeScript` (`defaults.ts:58-70`) are both false:
`isTypeScript` looks for "typescript" among frameworks, and TypeScript is a language. QA-128's
fix note already flags the Expo half.

## Evidence

`.claude/qa/shots/QA-207-before-expo-only-install-and-dev.png`

## Repro

`node .claude/qa/scripts/QA-128-verify.mjs <projectId>` on such a project.

## Fix

Root cause: two gaps. (1) Detection never named Expo, so `isExpoLike` was false for a registered app.
(2) `isTypeScript` looked for "typescript" among the framework names, but TypeScript is a language.

Fix (second round, after review of the first; the tester's verification below was of the first version):
- `stack.rs`: Expo is detected by parsing package.json and requiring `expo` as a key of `dependencies` or
  `devDependencies` (`depends_on`), at the root only. The first version searched the text for `"expo"`, which
  also matched `keywords`, a library's `peerDependencies` and so on. Tests: `expo_app_is_react_plus_expo`,
  `expo_named_elsewhere_in_package_json_is_not_an_expo_app` (sibling package, keyword, peerDependencies,
  script).
- `defaults.ts`: Typecheck row = the project's own `typecheck` / `type-check` script (`<pm> run <name>`) when it
  has one; else bare `tsc --noEmit` only when `profile.tscChecksRoot` (new, probed in `resolver.ts`
  `probeRoot`): package.json lists `typescript` AND the root tsconfig.json names files (`tsconfig.ts`; a
  solution-style `"files": []` + references, as Vite ships, checks nothing and would show a false green). A JS
  root with a TS module, no root tsconfig or no local typescript gets no bare row (no `npx tsc` fetching the
  unrelated package). Svelte/Vue/Nuxt/Angular keep their own checker: no bare tsc there.
- Expo with its own `build` / `lint` script gets that script, not `expo export` / `expo lint`.
- The `languages` plumbing of the first version is gone (not needed).

Files: `src-tauri/portal-core/src/domains/projects/modules/stack.rs`;
`src/lib/domains/actions/{defaults,resolver,types,tsconfig}.ts` (+ `tsconfig.test.ts`, `profile.test.ts`,
`resolver.test.ts`).

Checks: see the report to the lead (cargo test `modules::stack` 5 passed, clippy clean, vitest, eslint, prettier,
`pnpm check`). Not run against a live app.

For the tester, rerun the Expo fixtures: the Expo project needs a re-detect (project page, Re-detect) if it was
registered before this change; the Typecheck row now needs `typescript` in its package.json and a tsconfig.json
with files/include or none of `files: []`; a Vite-style solution tsconfig gives no Typecheck row unless the
project has a `typecheck` script. A bare scaffold still has no CI (no `test` script, QA-140/154).

## Verification

2026-12-15. Mode: browser UI on http://localhost:1420 backed by the real DEV daemon :18421 (`pnpm dev:web`, no window, no CDP). Fixtures: throwaway "QA Verify ..." projects under the session scratchpad, all removed afterwards.

Fixtures: Expo + TypeScript folders (package.json with expo/react-native, app.json, tsconfig.json, App.tsx). Ran `node .claude/qa/scripts/QA-207-create-via-ui.mjs` (Create Project form, the owner's flow) and `QA-207-verify.mjs <id>` (reads the Actions catalog, runs nothing).

Result: fixed. The form detects Frameworks "React, Expo", Languages "TypeScript", and the new project's Actions show Install Dependencies, Dev Server, Build (`npx expo export`), Lint (`npx expo lint`) and Typecheck (`npx tsc --noEmit`). A second fixture with a `test` script also gets Test and a CI workflow (Install -> Test -> Build). The bare scaffold has no CI, as the Fix note says.

Not verified live: the Svelte/Vue/Nuxt/Angular exclusion. This dev DB's frameworks table holds only React and Expo (Expo added by the first Expo fixture), so a SvelteKit fixture was stored with no framework and showed a Typecheck row; vitest covers the exclusion, I could not exercise it here.

Seen, not filed: projects created straight through the `create_project` RPC (no stack in the payload) showed only Install/Dev Server (+Test) on their first visit and stayed that way for 30 s, "Auto (default: npm)"; after one page reload the full catalog appeared. The form flow was complete on first load (about 4 s).

After: `.claude/qa/shots/QA-207-after-expo-created-via-form-actions.png`, `QA-207-after-expo-with-test-script-ci-actions.png`, `QA-207-after-expo-scaffold-actions-2.png`. (`QA-207-after-expo-scaffold-actions.png` and `QA-207-after-expo-with-test-script-actions.png` were taken before the catalog finished loading, with only the default rows; keep them, they are the first-visit state above. `QA-207-after-svelte-neighbour-actions.png` is the Svelte neighbour.)

### Round 2 (after the rework), 2026-12-15

Mode: browser UI on http://localhost:1420 with the restarted dev daemon :18421 (no window, no CDP). Throwaway "QA V2 ..." projects created through the Create Project form, all deleted afterwards. Ran `node .claude/qa/scripts/QA-207-round2.mjs` (11 fixtures: writes the folder, creates the project through the form, lists the Actions catalog) and `QA-207-round2-redetect.mjs <id>` (More > Re-detect stack, then the catalog).

Result: **verified** (all four of the rework's rules hold).

Expo is detected by package.json key:
- real app, `expo` in dependencies: frameworks React + Expo; Build `npx expo export`, Lint `npx expo lint`, Typecheck `npx tsc --noEmit` (typescript listed, tsconfig with include).
- `expo` only in devDependencies: Expo detected (Build/Lint as above).
- `expo` only in `keywords`, only in `peerDependencies`, or only `expo-status-bar`: frameworks React only, no Expo; the catalog is the plain package.json one (Install, Build `npm run build`, Test, Lint, CI). Same after Re-detect stack on all three.

Typecheck:
- script `typecheck`: row `npm run typecheck`; script `type-check`: row `npm run type-check`.
- typescript dependency + tsconfig with `include`: row `npx tsc --noEmit`.
- typescript dependency + solution-style tsconfig (`"files": []` + references): no Typecheck row.
- tsconfig with `include` but no typescript dependency: no Typecheck row.

Svelte exclusion (not reachable last time), now covered: a SvelteKit-style project created through the form stores no framework in a DB that has no "Svelte" row (the form only ticks frameworks that already exist), and its catalog then shows `npx tsc --noEmit`. After More > Re-detect stack (which adds the "Svelte" row and links it) the Typecheck row is gone: Install, Dev Server, Build, Test only. Side effects left in the dev DB by the app itself: framework rows "Expo" and "Svelte".

Seen, not filed: on a DB without a Svelte row, a freshly created Svelte project shows the bare tsc row until a re-detect (the seeded release DB has the row; the Fix note already says re-detect).

After: `.claude/qa/shots/QA-207-after-r2-expo-real.png`, `QA-207-after-r2-expo-keyword-only.png`, `QA-207-after-r2-typecheck-script.png`, `QA-207-after-r2-solution-tsconfig.png`, `QA-207-after-r2-tsc-include.png`, `QA-207-after-r2-svelte.png` (before re-detect), `QA-207-after-r2-svelte-redetected.png`.
