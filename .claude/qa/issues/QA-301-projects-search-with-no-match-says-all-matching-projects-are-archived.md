---
id: QA-301
title: Projects search with no match says "All matching projects are archived - turn on Show archived", even when nothing matches at all
status: verified
severity: minor
kind: copy
area: projects
mode: tauri
found: 2026-12-04
---

## Use case

Search for a project that is not there (for example one I just deleted, or a typo).

## Steps

1. Projects list ("Show archived" off).
2. Type `zzzzqqqq` in "Search projects...".
3. Read the empty state. Then turn "Show archived" on.

## Expected

"No projects match 'zzzzqqqq'." The archived hint only when at least one archived project would match.

## Actual

- Off: "No projects found. All matching projects are archived - turn on "Show archived" to see them." That is false: no project matches.
- Turning "Show archived" on gives "No projects found. Try adjusting your search criteria." - the true message.
- The same false hint appeared after I deleted the fixture project `qa-enduser-app` and searched its name, so a user who just removed a project is told it is archived (and might think the delete only archived it) when it is gone.

Principle: error/empty copy must be true; a wrong explanation sends the user down a wrong path.

## Evidence

`.claude/qa/shots/QA-301-before-search-no-match-says-archived.png`.

## Repro

Manual, steps above (typed text only; no data changed).

## Fix

Commit 4c7ba77d. New `projects/utils/projectFilter.ts` (`matchesProjectFilters`, `hasMatchingArchived`, `emptyFilteredHint`) used by `src/routes/projects/+page.svelte`. The "turn on Show archived" hint now shows only when turning it on would reveal a project that matches; with nothing matching it says so. The search term is trimmed once for both the predicate and the hint ("portal " matches "portal").

Checks 2026-12-15: svelte-check 0 errors 0 warnings, eslint and prettier clean, full pnpm lint exit 0, vitest 149 files / 1380 tests pass (2 unhandled errors from terminalStore.test.ts, a teardown race in wide runs only, in no changed file). A reviewer read the diff; its findings were fixed. Not yet tried in the running app.

## Verification

**Verdict: verified**

Date: 2026-12-16. Mode: browser on http://localhost:1420 (real dev daemon behind vite, data = dev copy). Playwright + Edge driving `/projects`.

#### Fixtures
The dev copy had no projects, so I created two through `/rpc/create_project` (via the page on 1420): `QA portal` (active) and `QA portal archived` (set archived with `set_project_archived`). Deleted at the end of the sweep (see final report).

#### What I ran (script: scratchpad t301.mjs / t301b.mjs)
Typed into "Search projects..." and read the empty state, with "Show archived" off unless stated.

| query | filters | what the page said |
| --- | --- | --- |
| `zzzzqqqq` | archived off | "No projects found / No projects match "zzzzqqqq"." |
| `zzzzqqqq` | archived on | "No projects found / No projects match "zzzzqqqq"." |
| `portal ` (trailing space) | archived off | lists `QA portal` (the active one only; archived one hidden as expected) |
| `archived` | archived off | "No projects found / All matching projects are archived — turn on "Show archived" to see them" (only the archived fixture matches) |
| `archived` | archived on | lists `QA portal archived` with an "Archived" badge |
| `ARCHIVED` | archived off | same archived hint (case-insensitive) |
| `zzzz ` (trailing space, no match, an archived project exists) | archived off | "No projects match "zzzz"." (no archived hint) |
| `   ` (spaces only) | archived off | list is unfiltered, `QA portal` shown |
| `archived` + "Starred only" on | archived off | "No projects match "archived"." (archived project is not starred, so no hint: correct) |
| (empty search) + "Starred only" on | | "No projects found / Try adjusting your search criteria" |

Console errors: none.

#### Result
All three Expected points hold: no-match says so (with the typed term, trimmed), "portal " finds "portal", the Show-archived hint shows only when an archived project would match (and respects other filters such as Starred only).

Screenshot: `D:\projects\portal-desktop\.claude\qa\shots\QA-301-after-archived-hint-only-when-it-matches.png` (hint case) and `QA-301-after-no-match-says-so.png` (no-match case; taken while the list was empty, but the text path is the same as the later run).
