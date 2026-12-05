---
id: QA-277
title: "Settings > Learning: dashboard lists raw JSON and internal ids, nothing explains what is learned or where it is used, intensity choices read the same"
status: verified
severity: minor
kind: copy
area: settings/learning
mode: tauri
found: 2026-12-04
---

## Use case

I heard the app "learns" my project setups. I open Settings > Learning to see what it knows and whether I can turn it down.

## Steps

1. Settings > Learning.
2. Read the status card, the intensity dropdown, then scroll to "Learning Dashboard".

## Expected

Plain sentence at the top: what is recorded (for example "the build and start commands you save on projects"), where it shows up (suggestions on New Project), and that it stays on this machine. Entries readable as "npm projects usually start with npm run dev".

## Actual

- The page opens with an unrelated card "AI Provider Configuration ... moved to the dedicated AI page" before any learning content.
- Nothing says what learning is for. "Patterns Learned 75 / Max: 500 per type", "Learning Events 1", "Preferences 0 / User preferences stored", "Pending Cleanup 0 events, 0 patterns" are internal counters.
- Dashboard rows are raw JSON, for example `{ "field": "start_command", "value": "npm run dev" }` tagged "Config" and "pm_npm", and `{ "framework": null, "package_manager": "npm" }`. A stray `{ "command": "tell me a joke" }` sits at the top. "Used 1 time . 100% success" is meaningless for a setting.
- Intensity options: "Fast - Minimal learning, basic patterns only", "Light - Limited analysis, basic suggestions", "Medium - Full analysis, contextual suggestions", "Deep - Advanced analysis, predictive actions". A user cannot tell Fast from Light, or what "predictive actions" would do to their projects.
- The header shows three unlabelled icon buttons (download, reset, a blue save disk) on a page where the controls seem to apply on change; it is unclear whether choosing an intensity needs Save.
- The dashboard's search box renders as a tiny empty square next to the magnifier.

Principle: say what the system does with my data in plain words; hide internal ids.

## Evidence

`.claude/qa/shots/QA-277-before-learning-dashboard.png` (copy of sweep-e2e3-settings-learning-dashboard), `.claude/qa/shots/sweep-e2e3-settings-learning.png`, `.claude/qa/shots/sweep-e2e3-settings-learning-intensity-open.png`.

## Repro

manual - steps above.

## Fix

Root cause: the Learning page was built around the stored data model (raw `pattern_data` JSON, internal context ids like `pm_npm`, counters named after tables) and never said what learning records or where it is used. Several labels also described things that do not exist: "Initialized: Yes" was a hard-coded badge, and the intensity copy ("processes in batches every 15 seconds", "predictive actions") describes Rust methods nothing calls. Checked against the code and the memory note before writing copy: intensity only gates which pattern kinds `learn_pattern` records (Fast = commands; Light = commands + workflows; Medium = all but code; Deep = all); reads (`get_suggestions`, outcomes) ignore it; the New Project form and the Frameworks/Languages/Package Managers "Recommended" lists are the only readers; command, workflow and code patterns and events are recorded but nothing reads them back.

Fix (all copy and presentation, no behaviour change):
- New "How learning works" card at the top: what is recorded, where it shows up, where it is kept. The unrelated "AI Provider Configuration" card moved to the bottom.
- Dashboard ("What Portal has learned"): rows are plain sentences ("Projects using npm usually start with "npm run dev""), with "Used for: ..." (or "Recorded only: not used for suggestions yet"), "Seen N times", confidence ("High confidence (100%)", the kept-vs-changed rate) and last used. Raw JSON is behind a per-row "Show raw" button. Tabs renamed Learned / Activity; the Preferences tab only appears when there are rows, and the on/off and level settings (stored as preferences) are filtered out.
- Intensity options and the text under the select now say what each level records, and that what was already learned keeps being used. Section renamed "What Portal remembers", says changes apply as soon as you pick one (the header icon buttons are the settings-wide Export/Reset/Save and do not apply to this page; left alone).
- Status card: removed the hard-coded "Initialized: Yes"; labels are Learning / On / Off / Level. "Memory Usage" card renamed "Stored data" with plain labels; the always-empty Preferences tile removed.
- Search box was a tiny square (Input and Select both flexed); now `sm:max-w-sm` input beside a `sm:w-52` select, stacked below `sm`. The kind filter lists only kinds present (it had no "config" option, the most common kind).

Files (worktree `D:/projects/portal-desktop-qa-nextB`, UNCOMMITTED): `src/lib/domains/settings/components/LearningSettings.svelte`, `.../learning/{LearningDashboard,LearningPatternsTab,LearningEventsTab,LearningPreferencesTab,LearningMemoryUsage}.svelte`, `.../learning/{intensity,format}.ts`, new `.../learning/{describe.ts,describe.test.ts,RawData.svelte}`.

Checks: `pnpm exec vitest run describe.test.ts` 19/19 (also caught a legacy-setup vs settings-page misclassification, fixed); `svelte-check` 4377 files 0 errors (worktree-local tsconfig, see QA-229); `pnpm lint` exit 0, "shadcn UI check passed". Live app NOT run: the rendered rows, the 1024x600 layout and the real data (75 patterns) are unseen.

Not fixed / for the lead: (1) `onItemAdded` on the Frameworks/Languages/Package Managers pages calls `learnPattern` directly, so turning learning Off does not stop those; the copy says Off stops project setups and Terminal commands only. (2) learned patterns ride along in an Online sync snapshot (only `learning_events` is stripped), so "stays on this machine" would be wrong; the copy says so. (3) The settings layout's Export/Reset/Save header buttons still show on this page.

## Verification

2026-12-05, mode tauri (instance 2, the owner's data copied: 71 learned patterns, 0 activity entries). Window 1280x800 (default), 1024x600 and 1920x1080 via viewport emulation. Scripts: `QA-277-live.mjs`, `QA-277-level.mjs`, `QA-277-dashboard.mjs`, `QA-277-sizes.mjs`, `QA-277-kinds.mjs`.

What now works:
- Top of the page is the "How learning works" card (what it records, where it shows up, where it is kept); the AI-provider card moved to the bottom. Status card has Learning On/Off + switch, Level, no hard-coded "Initialized". "Stored data" card has plain labels ("Things learned 71, Up to 500 of each kind", "Ready to clean up").
- Level applies without Save: picked Light, status card changed to Light at once, still Light after a reload (backend value kept), help text under the select changed to "Terminal commands and workflows are recorded. New project setups ... are not remembered ...". Restored to Medium. Options now read "Fast - Remembers Terminal commands only", "Light - ... Terminal commands and workflows", "Medium - Also remembers project setups and what you add in Settings", "Deep - Everything Medium does, plus code patterns". Shots `QA-277-after-level-options-open.png`, `QA-277-after-level-light-after-reload.png`.
- Learned tab: rows are sentences ("You ran "tell me a joke" in the Terminal", "You added the Rust framework", "Used for: Ranks the Recommended list on Settings > Frameworks", "Recorded only: not used for suggestions yet", "Seen once", "High confidence (100%)"). No raw JSON by default (checked the page text for braces and `"field"`); "Show raw" is a button per row (71) that opens a `<pre>` and turns into "Hide raw". Shots `QA-277-after-show-raw-open.png`, `QA-277-after-learned-tab-top.png`.
- Search is a real `<input>` 384x36 with a placeholder and a magnifier, next to an "All kinds" select; typing "npm" filters, nonsense shows "Nothing matches your search". Activity tab: "No activity recorded yet. Projects you create and Terminal commands you run will be noted here."
- Layout: 1024x600 no horizontal overflow, search and kind select fit in one row, the settings sub-nav and the content scroll separately (`QA-277-after-learned-dashboard-1024x600.png`, `QA-277-after-learning-1024x600.png`); 1920x1080 the content column is capped at about 700 px and centred in the area right of the settings nav (`QA-277-after-learning-1920x1080.png`), no stretching.

First-time-user copy check: the three bullets are true against the code notes in `## Fix` and plain. "Turn learning off below to stop it recording your project setups and Terminal commands" is honest about QA-283 (Settings pages still record) and about QA-284 (the Online-sync sentence). Two words are never explained: "workflows" (Light) and "code patterns" (Deep); a first-time user cannot tell what they would lose. "High confidence (100%)" on a Terminal command that was merely recorded is noise (confidence only means something for the setup rows). The "Last updated: 20:40:43" line in Status is a time with no date or subject (it is the last time this card was refreshed).

What is still wrong (filed separately, QA-277 itself is done):
- QA-285 (minor): the 11 `language` rows read just "Language" under a lowercase "language" pill and filter option; "Ruby" only shows in Show raw. Shot `QA-277-before-language-rows-read-just-language.png`.
- QA-286 (major): the Learning on/off switch the copy points at cannot turn learning off (flips, toast says "Learning turned on", backend stays on). Shot `QA-277-after-learning-off.png`.
- Known and left by the coder: the header Export / Reset / Save icon buttons still show on this page (they have aria labels now; Save toasts "Settings saved successfully" and has nothing to do with this page's controls). Not re-filed.
- Observation, not filed: the dashboard list is a nested scroll area inside the page scroll, so at 1024x600 only a few rows are visible at a time.
