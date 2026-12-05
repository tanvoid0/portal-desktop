---
id: QA-280
title: "AI > Code: page falls over to '500 Something went wrong' a few seconds after load (each_key_duplicate in ProjectWorkspaceList)"
status: verified
severity: major
kind: bug
area: ai/coder
mode: tauri
found: 2026-12-04
---

## Use case

Open AI > Code with a long project list (the release has 212 projects, some with repeated names such as two `apps`).

## Steps

1. Open `/ai/coder` on a build whose data has several projects that share a name or id-less key.
2. Wait 2 to 5 seconds. The composer renders first, then the whole page is replaced by an error card.

## Expected

The page stays up. Repeated project names are normal and must not break the list.

## Actual

"500 Something went wrong / Internal Error". Console: `Svelte error: each_key_duplicate - Keyed each block has duplicate key at indexes 3 and 4`, from `src/lib/domains/coder/components/ProjectWorkspaceList.svelte`. Seen twice on 2026-12-04 (once on main earlier, once on the integration build). Not known whether the key is a name, a path or an id.

## Evidence

`.claude/qa/shots/QA-135-after-auto-mode-after-multitask-visit.png` (first file shows the error card after the composer).

## Repro

manual - open `/ai/coder` against a copy of the release data. A unit test with two entries that share the key field should fail before the fix.

## Fix

Root cause: `ProjectWorkspaceList.svelte` keys its `{#each workspaces as workspace (workspace.path)}` on the folder path, and `groupSessionsByProject` (`src/lib/domains/coder/utils/sessionList.ts`) pushed one row per project without checking the path. The projects table has no unique constraint on `path`, so two projects at one folder (or two path-less projects, path `''`) gave two rows with the same key; after the `byLabel` sort they sit side by side (the "indexes 3 and 4"). Repeated names alone do not collide, the path does. A second row was also wrong on its own: it re-rendered the same sessions and shared the first row's expanded/active/order state, because all of that is keyed by path, and the component already resolves a row back to its project with `projects.find(p => p.path === workspace.path)` (first match), so the second project was never separately selectable.

Fix: `groupSessionsByProject` now emits one workspace per path (the first project at a path stands for the folder; the `seen` set that already de-duplicated orphan folders now guards the project loop too). Row keys stay `workspace.path` and are unique by construction, orphan folders included. No render-time dedupe or try/catch.

Other keyed `{#each}` in `src/lib/domains/coder/` checked: `AskUserCard` options (already `new Set`-deduped in `parseQuestions`), workspace tabs (`upsertTab` de-dupes by id), git changes (`git diff` and `ls-files --others` are disjoint, one row per path), terminal tabs, sub-agents, pending changes, thread rows (`t.id`). Tool-call ids (`CoderFeed`) come from the model and the whole coder treats them as unique per thread (`pending_key = thread:call`), so left alone.

Files: `src/lib/domains/coder/utils/sessionList.ts`, `src/lib/domains/coder/utils/sessionList.test.ts` (4 new cases).

Checks: `pnpm exec vitest run src/lib/domains/coder/utils/sessionList.test.ts` 13 passed (3 of the new cases fail with the guard removed, confirmed). `pnpm lint` passed (prettier clean, eslint 0 errors, shadcn UI check passed; eslint on the touched files alone prints nothing). `pnpm check`: 52 errors, none in touched files, all the worktree's missing SvelteKit route types (`./$types`, implicit-any `url`/`params`) that come with the shared-node_modules junction here. The live app was not run.

Worktree: `D:/projects/portal-desktop-qa-nextA`, branch `fix/qa-280-282-coder-crash-and-copy`, changes uncommitted.

## Verification

2026-12-05, mode tauri (throwaway dev instance 2, debug exe built from main 0821300, vite from the integ tree on :1420, CDP :9223, rpc :18422). Instance 2 carries a copy of the release data: 212 projects, 159 with an empty path and 11 folders shared by two projects (clean-portfolio/portfolios, portal_web x2, agentic-ai/agent-platform, hearth x2, mecha x2, ...), i.e. exactly the shape that crashed before.

- `CDP_PORT=9223 node .claude/qa/scripts/QA-280-live.mjs`: /ai/coder loaded, watched 9 s after load and after each of two reloads: no "500 / Something went wrong", no `each_key_duplicate`, console clean. PASS. Shot `.claude/qa/shots/QA-280-after-coder-page-up-after-reloads.png`.
- `QA-280-rows.mjs`: for each of the 11 shared folders the workspace list shows one row, named after the first project at that path ("portfolios", "agent-platform", "griddle"... do not appear as extra rows).
- Own collision: registered "QA Dup A" and "QA Dup B" at one new folder; `QA-280-dup.mjs`: "QA Dup A" 1 row, "QA Dup B" 0 rows, page stays up, console clean. Shot `.claude/qa/shots/QA-280-after-two-projects-one-folder.png`.

Result: fixed. Side note: the second project of a shared folder is not reachable from the coder workspace list at all (by design of the fix: one row per folder); fine for now, the Projects page still lists both. Fixtures removed.
