---
id: QA-331
title: "New project says \"Nothing was detected in this folder\" when it did detect the stack, on a database with no entry for that stack yet"
status: verified
severity: minor
kind: ux
area: projects/create
mode: tauri
found: 2026-12-07
---

## Use case

Add a project and see its detected stack.

## Steps

1. On a database with no Rust/cargo entries (fresh install), New Project.
2. Enter a folder with `Cargo.toml`.

## Expected

Rust and cargo shown as detected chips.

## Actual

The three pickers are empty with "Nothing was detected in this folder. Pick them yourself if you want them.", while the commands below are filled with `cargo build / run / test`. Opening the new project then fills cargo and Rust by itself. Same on the pnpm fixture (log: "Project analysis completed ... package_managers: [pnpm]" with the same message on screen).

## Evidence

`.claude/qa/shots/QA-331-before-nothing-detected-rust-folder.png`

Likely place (from code): `projectForm.svelte.ts` `matchIds` only maps detected names to entries that already exist, so `detectedChipCount` is 0.

## Repro

manual - steps above

## Fix

Fixed: the form now tracks detected names that have no list entry (`detectedUnlisted`) and says "Found X in this folder, but the lists have no entry for it yet" instead of "Nothing was detected". Unit test added. Not seen live.

## Verification

Verified.

QA-331: New Project no longer says "Nothing was detected" when it detected a stack the lists have no entry for.

- Date: 2026-12-18
- Mode: dev:web (http://localhost:1420, daemon 18421) in headless Edge via Playwright (`playwright` from the repo's node_modules, channel msedge), 1280x1000 and once at 1024x600. Not the Tauri window. Build under test: branch autopilot/board-2026-12-18 with 88c27175. Scripts: `q331.cjs` and `q331b.cjs` in `C:\Users\tanvo\AppData\Local\Temp\claude\s\560886297483\scratchpad`.

**State of the dev data when I started**

Settings lists: Languages = JavaScript, TypeScript; Package Managers = npm, pnpm; Frameworks = React, Expo, Svelte. So Rust, cargo, Go, go mod, Python and yarn have no entry. Projects list was empty (0 projects).

**What I ran**

Fixture folders in the scratchpad `fixtures\` folder; each path typed into the Project Path field of /projects/create with one fill (one analysis), Create never pressed.

1. `qa-rust` (Cargo.toml + src/main.rs; two unlisted names). Hint under the pickers: "Found cargo, Rust in this folder, but the lists have no entry for it yet. Add it in Settings, or pick another." Pickers empty. Command fields still filled: build `cargo build`, start `cargo run`, test `cargo test`, each with its "Detected from the project folder / Clear" hint. Name filled `qa-rust`. Before the fix this said "Nothing was detected in this folder." Shot: `QA-331-after-qa-rust.png` (and `QA-331-after-qa-rust-1024x600.png`: hint stays on one line at the minimum window).
2. `qa-pyfile` (only main.py; exactly one unlisted name). Hint: "Found Python in this folder, but the lists have no entry for it yet. Add it in Settings, or pick another." Shot: `QA-331-after-qa-pyfile.png`.
3. `qa-go` (go.mod; two unlisted). Hint: "Found go mod, Go in this folder, but the lists have no entry for it yet. ..." Commands filled: `go build ./...`, `go run .`, `go test ./...`. Shot: `QA-331-after-qa-go.png`.
4. Control, listed stack `qa-node-pnpm` (package.json + pnpm-lock.yaml): pnpm chip and JavaScript chip shown, hint "Detected from the project folder; remove any that are wrong." Shot: `QA-331-after-qa-node-pnpm.png`.
5. Control, empty folder `qa-empty`: hint "Nothing was detected in this folder. Pick them yourself if you want them." (unchanged wording). Shot: `QA-331-after-qa-empty.png`.
6. Switching folders in one form session without reload: rust -> node-pnpm -> empty -> pyfile -> rust -> (re-detect button). Each step showed the right hint for its folder (unlisted / chips / nothing / unlisted / unlisted); the unlisted text did not stick to the next folder. Re-detect on qa-rust gave the same unlisted hint.
7. Missing folder (`...\does-not-exist`): red "Project path does not exist" under the path field, no stack hint. One expected console 500 from the analyze call for that path; no other console errors in any run.

**Copy check**

- One name: "Found Python in this folder, but the lists have no entry for it yet." reads fine.
- Two names: "Found cargo, Rust in this folder, but the lists have no entry for it yet." The names are comma-joined and the sentence still says "it" (singular), and the order is package manager before language. Understandable, a small grammar nit; "for them" or "for it/them" would read better with two names.

**Residuals (not blocking the verdict)**

- Partial case is still silent: folder `qa-node-yarn` (package.json + yarn.lock). JavaScript is listed so one chip is set (hint "Detected from the project folder; remove any that are wrong."), yarn has no list entry and is dropped without a word. The fix only speaks when no chip was set (`detectedChipCount > 0` wins in ProjectForm.svelte). Same root cause as the issue, smaller blast radius; the lead may want a follow-up issue (suggestion: show the unlisted names whenever `detectedUnlisted.length > 0`, with the chip text first). Shot: `QA-331-after-qa-node-yarn.png`.
- Clearing the Project Path field (step 6 of the sequence) leaves the last hint on screen ("Found cargo, Rust in this folder ..." with an empty path). `handlePathChange` does not reset `analyzed` or `detectedUnlisted` for an empty path. Pre-existing for the other two messages too, but the new one now names a stack for a path that is no longer there.
- The hint has no link to Settings > Languages / Package Managers; "Add it in Settings" is plain text.
- Not tested: dark theme; adding a Rust/cargo entry and re-running (would change settings; the listed-stack control in item 4 covers the chip path); the Tauri window; a very long list of unlisted names (Cargo/Go give two at most here).

**Cleanup**

No project created (Create never pressed; /projects still shows "No projects found", 0 total). No Settings entry added, edited or deleted; no Suggested "+" was clicked. Fixtures remain only under the scratchpad `fixtures\` folder. Screenshots kept in this folder.
