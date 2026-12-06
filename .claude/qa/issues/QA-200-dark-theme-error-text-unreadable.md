---
id: QA-200
title: Dark theme error text (text-destructive) is dark red on near-black, 1.87:1
status: verified
severity: major
kind: a11y
area: app-wide (seen on projects/sync External drive)
mode: tauri
found: 2026-11-30
---

## Use case

Read why something failed, in the dark theme.

## Steps

1. Dark theme.
2. Any `text-destructive` message, e.g. External drive row "Cannot check the drive copy · …".

## Expected

Error text is at least as readable as normal text (WCAG AA 4.5:1 for small text).

## Actual

`text-destructive` computes to rgb(127,29,29) on rgb(18,18,18): contrast 1.87:1. Light theme
is 3.57:1. `text-status-error` in dark is 3.68:1. The message is the hardest thing to read on
the screen. About 114 svelte files use `text-destructive`.

Cause: `src/app.css:162` `--destructive: 0 62.8% 30.6%` is a fill colour also used as text.
Changing the token also changes destructive buttons, so check both.

## Evidence

`.claude/qa/shots/QA-200-before-dark-error-text.png` (fake drive backend, real rendering)

## Repro

`node .claude/qa/scripts/QA-200.mjs` (prints the ratios for both themes)

## Fix

Root cause: one token, `--destructive`, was doing three jobs (text, border/ring/tint, solid
button fill) and in dark it was picked for the fill (30.6% lightness, 1.87:1 as text). Light had
the mirror problem: 60.2% lightness is 3.57:1 as text and only 3.76:1 under the button's white
label. `--status-error` (text for disk/terminal errors, also bar and dot fills) had the same
shortfall in both themes (3.57 light, 3.68 dark).

Fix is at token level, so none of the ~114 `text-destructive` files change:

- `src/app.css` light: `--destructive` and `--status-error` 60.2% -> `0 72% 40%`. One darker red
  clears AA both as text and as a fill under a white label.
- `src/app.css` dark: `--destructive` and `--status-error` -> `0 94% 70.5%` (a light red, readable
  on near-black), and `--destructive-foreground` -> `0 0% 9%` so a *solid* destructive fill
  (`bg-destructive text-destructive-foreground`, used by CredentialCard, theme.ts, the tag
  remove buttons) gets a dark label instead of white-on-light-red. The vendored Button/Badge
  already dim the fill in dark (`dark:bg-destructive/60`, `/70`) under `text-white`, which is
  the shape this token expects; `ui/` is untouched.
- `MongoPane.svelte`, `RedisPane.svelte`: the confirm button was `bg-destructive text-white`,
  which would have become white on light red in dark. Now `text-destructive-foreground`
  (white-ish in light, dark in dark). Nothing else in `src/` pairs `bg-destructive` with a
  hard-coded white label (grepped `bg-destructive`, `text-white`, `destructive-foreground`);
  RunProgressBar, contextUsage and DeviceRow use it as a label-less indicator colour.
- `TaskTagInput.svelte`, `TemplateManager.svelte`: the remove-tag (x) ghost button had
  `hover:bg-destructive hover:text-destructive-foreground`, but the vendored ghost variant's
  `dark:hover:bg-accent/50` won in dark, so the fill stayed grey and the new dark label would
  have vanished on it (found in review). Added `dark:hover:bg-destructive` so it turns red on
  hover in both themes, label 6.4:1.
- Regression test `src/lib/utils/themeContrast.test.ts` (33 cases, node, no app) reads the real
  tokens from `app.css` and asserts AA for text on background/card/popover/muted/accent, on the
  `/10` and `/20` tints, and for the button/badge/foreground labels. It fails 30 of 33 against
  the old tokens. Printable form: `node .claude/qa/scripts/QA-200-tokens.mjs [css-file]`.

Contrast ratios from the CSS tokens (ratio, before -> after; AA small text needs 4.5):

| text-destructive on        | light         | dark          |
| -------------------------- | ------------- | ------------- |
| background                 | 3.57 -> 6.59  | 1.87 -> 6.69  |
| card / popover             | 3.76 -> 6.95  | 1.72 -> 6.16  |
| muted / accent             | 3.45 -> 6.38  | 1.51 -> 5.40  |
| `bg-destructive/10` (card) | 3.30 -> 5.86  | 1.68 -> 5.37  |
| `bg-destructive/20` (card) | 2.89 -> 4.89  | 1.62 -> 4.53  |
| text-status-error, bg      | 3.57 -> 6.59  | 3.68 -> 6.69  |
| text-status-error, card    | 3.76 -> 6.95  | 3.39 -> 6.16  |

Fills, so buttons are not worse: Button white label light 3.76 -> 6.95 (hover/90 3.38 -> 5.92);
dark Button `/60` over card 13.2 -> 5.74, Badge `/70` 12.4 -> 4.74 (muted 4.53); solid
`destructive-foreground` label light 3.60 -> 6.65, dark 8.97 -> 6.40. The dark fills are less
contrasty than before but all stay AA. The dark value was searched to keep both the text (on the
`/20` menu-row tint) and the Badge label above 4.5; the margin is thin (4.53), so a later
lightness change needs `themeContrast.test.ts` to stay green.

Checks: `vitest run --project server src/lib/utils/themeContrast.test.ts` 33 passed (30 failed on
the old css); `pnpm check` 0 errors; `prettier --check` clean on the changed files; the full `pnpm lint` is run once on the branch tip (QA-240 commit).
No MCP impact. Not run in the app: the dark and light rendering of real screens, see below.

Needs the tester's live run: `node .claude/qa/scripts/QA-200.mjs` in both themes (prints computed
ratios for `text-destructive`, `text-status-error`, muted), then look at an External drive error
row, a destructive confirm dialog (Credentials delete, Mongo/Redis confirm) and a destructive
Button/Badge in dark, for label legibility.

## Verification

2026-12-07, **verified**. Mode tauri: throwaway instance 2 (exe `D:\build\qa-exe-main`, built from main;
vite from this worktree at 34212ab1; CDP :9223, rpc :18422). Contrast = computed text colour against
every ancestor background composited, measured on the running screens (a screenshot pixel check on the
validation message agrees: 6.16 vs 6.13). AA small text needs 4.5.

| real element                                          | dark            | light           |
| ----------------------------------------------------- | --------------- | --------------- |
| Task form "Title is required" (card)                  | 6.13            | 6.96            |
| Vault unlock dialog "Invalid master password"         | 6.67            | 6.61            |
| Project menu "Delete", rest                           | 6.13            | 6.96            |
| Project menu "Delete", focused (`/20` dark, `/10`)    | 4.53            | 5.86            |
| `text-status-error` CPU/RAM percentages (card, page)  | 6.13 / 6.67     | 6.96 / 6.61     |
| Credential delete confirm, rest / hover               | 6.38 / 5.29     | 6.67 / 5.69     |
| Mongo delete confirm, rest / hover                    | 6.38 / 5.29     | 6.67 / 5.69     |
| Mongo pane `Button variant=destructive` "Delete"      | 6.08            | 6.96            |
| Settings > Theme destructive Button, rest / hover     | 5.83 / 5.83     | 6.96 / 5.94     |
| Destructive Badge ("Error", GitHub "Needs reconnect") | 4.73            | 6.96            |
| TaskTagInput tag remove (x), on hover (red fill)      | 6.38            | 6.67            |

Lowest value anywhere: 4.53 (dark focused menu item), passing with a thin margin.
Destructive dialogs were opened and cancelled only; both credential rows still there afterwards.

Shots (main checkout `.claude/qa/shots/`): `QA-200-after-{title-required,vault-wrong-password,
destructive-menu-item,credential-delete-confirm,mongo-delete-confirm,task-tag-remove-hover,
task-form-validation,settings-theme,home}-{dark,light}.png`. The two `QA-200-after-blank-first-compile-*`
shots were taken before vite finished its first compile and show nothing.
Scripts: `.claude/qa/scripts/QA-200-live-*.mjs`.

Mongo note: this branch's frontend predates QA-249, so against main's exe its editing switch errors
("choose a database to enable editing for"). The pane was shown editable by faking only the `editable`
flag in the `db_list_sources` reply (backend stayed read only), on mongod's own `local.startup_log`.

Not reached: RedisPane confirm (no Redis server; same class string as the measured Mongo one);
TemplateManager delete hover (`TemplateManager.svelte` is not imported anywhere, so no screen shows
it); the External drive error row (drive screens left alone; same `text-destructive` token);
Terminal and Disk error states (same `--status-error` value as the percentages above).

Merge note: the branch is behind main. A `git merge-tree` dry run against main is clean and keeps
`text-destructive-foreground` in both panes. On the unmerged branch `/ai/coder` still shows
"500 each_key_duplicate": that is QA-280, whose fix (33c6ba32) is on main but not in the branch.
