---
id: QA-300
title: A dev server prints "ready on http://localhost:5187" in Run details but there is no way to open it
status: verified
severity: polish
kind: ux
area: pipeline-runs/[id]
mode: tauri
found: 2026-12-04
---

## Use case

Start the dev script, then open the app it serves.

## Steps

1. Project > Start > Run > "View output".
2. Read the live output ("QA app ready on http://localhost:5187").

## Expected

Either a clickable URL or an "Open in browser" button once a URL appears (or the project's Dev Port is known).

## Actual

The URL is plain text in the output block. The page offers Stop, "Run in terminal", and two copy buttons labelled "Command" and "Output" (QA-218) but nothing to open the server. The project's Dev Port field was left empty (placeholder 5173), so the app does not know the port either.

Why needs-decision: this is a feature call (detect URLs in output vs use the Dev Port setting vs leave to the terminal), not a defect.

## Evidence

`.claude/qa/shots/QA-300-before-server-url-plain-text.png`.

## Repro

Manual, steps above.

## Fix

Root cause: `ActionRunDetail` rendered the run output as one text node (`<pre>{text}</pre>`), so a printed dev-server address was inert text. Fix per the owner decision (linkify, open through the Tauri opener, detect from the output, Dev Port not needed):

- New `actions/outputLinks.ts`. `linkifyLocalUrls` splits already escape-stripped output into plain runs and loopback links. A candidate `http(s)://...` token is trimmed of trailing prose punctuation and unbalanced closers, parsed with `URL`, and only kept when the scheme is http(s), there are no credentials, and the host is exactly `localhost`, `127.0.0.1` or `[::1]` (so `localhost.evil.test`, `localhost@evil.test` and `?next=http://localhost` do not link). The opened address is the parsed `href`, not the raw text.
- Output stays text: the block renders `{#each}` segments with `{text}` and an `<a>` per link. No `{@html}`; the markup test shows `<img onerror>` stays plain text.
- Streaming: the component derives `segments = linkifyLocalUrls(text)`, on the same 1 s poll that already re-runs `toTerminalText` over the whole buffer (the live source ends every line with "\n"). An earlier version of this fix kept an incremental scanner (`OutputLinkifier`); review found it saved almost nothing next to that existing whole-buffer pass, so it was removed. The scan is one linear regex pass per poll.
- Clicking calls `openExternalUrl` (`$lib/utils/tauri`, the plugin-opener wrapper the repo already uses; `opener:default` allows `http://*`), after `preventDefault` so the webview never navigates away. Middle click is prevented too. A failure shows a toast (and so reaches the app log).
- Copy buttons ("Command", "Output") copy from the run record, not the DOM, so they are unchanged; the text inside the `<pre>` is identical to before, so selecting and copying by hand is too.

Files: `src/lib/domains/actions/outputLinks.ts` (+ `outputLinks.test.ts`), `src/lib/domains/actions/components/ActionRunDetail.svelte` (shared by `/pipeline-runs/[id]`, the `/pipeline-runs` rail and the project Actions tab).
Checks: `vitest --project server` on actions, tasks, terminal and projects/utils (8 new for the linkifier, including a URL at the end of a final line with no newline); `pnpm check` 0 errors (123 existing warnings, none new); `pnpm lint` exit 0 (prettier clean, eslint 0 errors, only the repo's existing prefer-const warnings on $props(), shadcn check passed).
Not run live: Project > Start > Run > View output with a script that prints `ready on http://localhost:5187`, click the link, expect the system browser at that address and Portal still on Run details; check the link shows while the run is live and after it finishes.
Not covered: `0.0.0.0` and LAN addresses (`Network: http://192.168...`) are deliberately not linkified; the pipeline step log viewer (`StepLogViewer.svelte`) is a different component and is unchanged.
Other ids: none.

## Verification

2026-12-07, tauri (throwaway instance 2, vite from the worktree at `9a0647e3`, debug exe `D:\build\qa-exe-main`). **Verified.** Fixture project "QA 300 fixture" in a temp folder, run with the project's Run button (`npm run dev`), then "View output". Scripts in the main checkout: `QA-300-verify.mjs` (live), `QA-300-verify-after.mjs` (ended, rail, project tab, copy), `QA-300-verify-edges.mjs`.

- Linked, while running and after "success · exit 0": `http://localhost:5187`, `http://127.0.0.1:5188/a/b?x=1` (trailing full stop left out), `http://localhost:5187/ok`, and the URL on the last line.
- Plain text: `https://example.com/x`, `http://localhost.evil.test`, `http://user@localhost:5187/secret`, the 192.168 address; `<img src=x onerror=alert(1)>` stays literal.
- Click calls `plugin:opener|open_url` with `{"url":"http://localhost:5187/"}`; Portal stays on the page; the system browser gained a tab (Edge window title "and 6 more pages" to "and 7 more pages"). Middle click: no call, no navigation.
- Same on `/pipeline-runs/[id]`, the `/pipeline-runs` rail and the project Actions > History detail.
- "Command" copies `npm run dev`; "Output" copies the raw lines with no markup.
- Keyboard: Tab from "Output" lands on the link with a visible outline, Enter opens it. A forced opener failure shows an error toast (opener intercepted for these two checks).
- Link contrast: 4.74:1 light, 4.11:1 dark (the `text-primary` token, underlined).

Shots: `QA-300-after-run-details-live-link.png`, `QA-300-after-run-details-ended-link.png`, `QA-300-after-pipeline-runs-rail-link.png`, `QA-300-after-project-actions-tab-link.png`, `QA-300-after-link-keyboard-focus.png`, `QA-300-after-open-failure-toast.png`, `QA-300-after-run-details-dark.png`.

## Owner decision (2026-12-06)

Linkify http(s) localhost URLs in run output so they open in the browser (open via the Tauri opener, not an in-app webview). Detect from the output; the Dev Port field is not required.
