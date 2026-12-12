# Coder revamp — plan and status

Goal: one Coder workspace where the provider (Portal engine, Claude Code, Codex, Cursor, any ACP
agent) is a property of a thread, not a tab you navigate to. The hub (Rust) owns every thread, so
the desktop window, Portal Mobile and a browser all see the same thread live and can catch up
after a gap. Every provider gets the same feed, a diff view, and controls that match what it can
really do.

Borrowed from T3 Code (`pingdotgg/t3code`, MIT): its UX and its server-authoritative,
event-sourced thread model. Not borrowed: its transport (Effect RPC); the daemon's `/rpc` +
`/events` already do that job (see [REMOTE_ARCHITECTURE.md](REMOTE_ARCHITECTURE.md)).

PCORE = `src-tauri/portal-core/src/domains`. Coder FE = `src/lib/domains/coder`.

## Status

Board: epic #1907.

| phase | board | what                                                     | size | state             |
| ----- | ----- | -------------------------------------------------------- | ---- | ----------------- |
| 0     | —     | land #1836 (sidebar) and #1845 first                     | —    | #1836 landed      |
| 1     | #1916 | server-owned threads: one replayable event log, commands | L    | built; S5 pending |
| 2     | #1908 | one thread list, provider + model picked in composer     | M    | built, see Status |
| 3     | #1909 | honest per-provider capabilities, mid-thread switching   | M    | built, see Status |
| 4     | #1910 | diffs for every provider via git checkpoints             | M-L  | built, see Status |
| 5     | #1911 | shared composer and feed polish                          | L    | part built        |
| 6     | #1912 | ACP adapter, provider handoff, multi-model fan-out       | L    | built, see Status |
| 7     | #1913 | Portal engine as an `AgentBackend`                       | XL   | decide after 1-6  |

State as of 2026-12-09, read from the tree and git history (tests and the app were not run):

- **Phase 0:** #1836 landed (`1e1d8531`). #1845 does not appear by number in the git log;
  confirm on the board.
- **Phase 1:** slices S1 to S4 are in: `PCORE/threads/` (decide, apply, hub, store, legacy
  importer), the Portal engine and the CLI adapters both feed the hub, the Coder and Agents
  screens read `threadStore.svelte.ts`, `eventsToMessages.ts` is deleted, and the mobile shell
  alerts on `approval_requested`. **S5 is open:** the legacy `coder://*` emits in
  `coder/service.rs`, the `messages_json` dual-write and the agents ring buffer are still there,
  and the three done-scenarios in the design doc (reload mid-turn, second client after a forced
  lag, approve from both) are not recorded as run on real data.
- **Phase 2 (2026-12-09):** built and run in the dev app; `check`, `lint` and vitest pass. Seen
  working: the one list, the Working section, "Waiting for you" on a real approval, a real Claude
  Code thread, provider switches that keep the draft, delete, Overview, and the old deep links.
  **Not seen:** a Codex or Cursor thread (not installed here), a Portal thread (no reachable
  engine, and the dev data has no projects), so badges and chips with two providers are covered by
  unit tests only; the phone build. What changed:
  - One list: `UnifiedThreads` (`coder/state/unifiedThreads.svelte.ts`) reads `coder_thread_list`
    for every provider (sub-agent children hidden, as Portal's list did). Both panels render it in
    `CoderSessionList`: a provider badge once more than one provider has threads, a **Working**
    section on top (running or waiting), provider chips, a "Waiting for you" badge, and an
    Overview link in the footer.
  - One page: `/ai/coder` picks the body by provider. `?id=` is a Portal thread,
    `?provider=<backend>[&session=<id>]` a backend's, `?session=<id>` alone is looked up in the
    list. Engine tabs (`CoderEngineTabs`, `engineTabsFor`, `isAgentTabRoute`) are gone;
    `/ai/coder/<backend>[/<session>]` and `/ai/agents` redirect. Links go through
    `sessionPath(provider, id)`.
  - New thread: two pickers in the empty composer (`ProviderModelPicker`, groups built in
    `utils/modelChoices.ts`). The provider is a button each, the open one named and the rest
    logo-only; the model is a dropdown of that provider's own models only: the Agent Platform's by
    engine (it is the provider the app used to call "Portal", `PORTAL_PROVIDER_LABEL`, with its own
    mark `static/agent-platform.svg`), a backend's with a typed id where it can't list its models.
    On an open thread the provider is fixed, so only the model dropdown shows. The Agent
    Platform's topbar selector shows only on an open thread. Picking another provider hands the
    prompt and folder to its launcher (`startOnProvider`, on that provider's default model); the
    first send fixes the provider.
  - **Still open in Phase 2:** each panel still owns its own `CoderShell`, so the sidebar remounts
    when the provider changes. The agents panel shares the global `coderUi` workspace state (stars,
    order, expansion) by decision. `coder_thread_list` was checked against `agents_list_sessions`:
    all 206 rows present.
- **Phase 3 (2026-12-10):** built. Run on the dev daemon with the real CLI (2.1.333): launch, mode
  and model switch mid-thread, refused modes and models, switch while ended then resume. In the
  app only the launcher's permission chip was looked at; the open thread's chip and picker, and the
  Portal panel's, were not clicked.
  - `AgentBackend::capabilities()` returns `ProviderCapabilities`; Portal's set is
    `coder/capabilities.rs`. Clients read both from one command, `coder_capabilities(provider)`,
    not the thread snapshot: the set is per provider, and a launcher has no thread to snapshot.
  - Commands `agents_set_permission_mode` and `agents_set_model`. A live CLI switches first
    (`control_request`), so the log never shows a mode or model it refused; an ended thread records
    the pick and resumes in it. The mode is `ThreadState::permission_mode`, also fed by what the
    CLI reports.
  - Claude Code lists Ask, Accept edits and Plan. `bypassPermissions` is left out: the CLI refuses
    to switch to it unless it was launched with checks off, and the RPC now refuses it too. Codex
    and Cursor list no modes and no model switch (Codex maps both modes to one policy).
  - Found: headless Claude has no `ExitPlanMode`, so a plan arrives as text and the user leaves
    plan mode with the chip. In plan mode the CLI runs Haiku's turns on Sonnet.
  - Effort picker (2026-12-10): `ProviderCapabilities::efforts` (Claude Code: low, medium, high,
    xhigh, max; nobody else lists any), `--effort` at launch and resume, `agents_set_effort` for a
    live thread, kept as `ThreadState::effort` (null = the provider's default). The CLI answers
    "success" to a level the model lacks, so the adapter reads back what it applied and refuses
    instead. Run on the dev daemon with the real CLI; in the app, the launcher's and an open
    thread's effort, permission chip and model picker were clicked, a refused model included.
  - Left: Codex's per-turn overrides (Codex is not installed here). A model picked after an effort
    it lacks (Haiku 4.5, Opus 4.6's xhigh) is not checked: the CLI quietly runs at its own level.
- **Phase 4 (2026-12-10):** built. Run on the dev daemon with real Claude Code turns in a test
  repo: each turn showed only its own files, Revert put them back (from the panel too), a file
  edited since was skipped and listed, and deleting the thread removed its refs. Codex and the
  Portal engine were not run; the hub path they share is covered by a Rust test.
  - `coder/checkpoint.rs` saves git **trees**, not commits, so checkpoints stay out of
    `git log --all` and an unchanged turn has equal ids. A turn's two trees are in
    `ThreadState::checkpoints` (the last 20), logged by one event, `TurnCheckpointed`.
  - The start is taken before the agent can edit: ahead of the `StartTurn` effect, and before the
    process starts in `start_run` and `resume_session`. A failed checkpoint is logged and costs
    the turn its diff, never the turn. It takes 0.3 to 0.8 s on the largest project (5,026
    files), up to 1.5 s the first time, which is what each turn now waits.
  - Revert undoes only what changed during the turn and leaves alone any file edited since, any
    file older than the turn, and any path something else now occupies. It says so per file.
    Commands: `coder_turn_changes` (cap `coder`) and `coder_revert_turn` (cap `coder.exec`). Both
    take a turn number, never a tree.
  - The limit: a checkpoint cannot tell who wrote a file, so edits another session makes in the
    same folder while a turn runs show as that turn's, and Revert undoes them. The confirmation
    says so.
  - "Uncommitted" and "vs base branch" also read a CLI thread's own folder, project or not
    (`coder_list_git_changes`). Committing from there still needs a project
    (`ensure_known_root`).
  - Left: checkpoints need the workspace to be the root of a git repository. Nothing rewinds the
    conversation.
- **Phase 5, part built:**
  - Feed verbosity (All / Hide successful / Zen), a filter in `utils/feedBlocks.ts`.
  - Ctrl+K palette over every provider's threads (`CoderThreadPalette.svelte`, `utils/threadPalette.ts`).
    Each panel mounts it, because "open" differs: Portal's threads open in place, another provider's
    by navigating.
  - Shortcuts (`CoderShortcuts.svelte`, `utils/coderShortcuts.ts`; Cmd for Ctrl on a Mac): Ctrl+K the
    palette, Ctrl+Shift+O new thread, Ctrl+Shift+A the next Working thread, Ctrl+Shift+M the model
    picker, Ctrl+Shift+P the permission picker. A control that owns its open state registers with
    `state/shortcutBus.svelte.ts` and opens when asked; the sidebar shows a search button only
    while a palette is mounted. Ignored inside a terminal and while another dialog, popover or menu
    is open. Every control's tooltip carries its shortcut.
  - `@` file mentions (`utils/fileMention.ts`, `FileMentionMenu.svelte`, `CoderComposer.svelte`):
    typing `@` at a word's start lists the workspace's files, best match first (arrows move, Enter
    or Tab inserts `@path`, Esc closes). `coder_find_files` (cap `coder`, `file_search.rs`) lists
    through `git ls-files --cached --others --exclude-standard` so `.gitignore` is followed, or a
    walk that skips `node_modules`, `target` and the like outside a repo; the listing is reused for
    5 s so one mention runs git once. It reads the same folders as `coder_list_git_changes`, a CLI
    thread outside every project included. The text only names the file: the provider reads it.
  - `/` commands (`utils/slashCommand.ts`, `SlashCommandMenu.svelte`, `CoderComposer.svelte`): a `/`
    as the first character of a message lists, in the same kind of menu as `@`, this app's own
    actions (model, permissions, new thread, find a thread, jump to Working; each only where the
    page can carry it out, through `shortcutBus.perform`, which `CoderShortcuts` answers) and, in a
    Claude Code thread only (`claudeCommands`), Claude's custom commands and skills.
    `coder_list_slash_commands` (cap `coder`, `slash_commands.rs`) reads `commands/**/*.md` (a
    subfolder is part of the name, `team:review`, as the CLI lists them) and `skills/<name>/SKILL.md`
    under the folder's `.claude` and the user's `~/.claude` (or `CLAUDE_CONFIG_DIR`). Links are not
    followed inside the project, since a repository can carry one that points anywhere; a skill with
    `user-invocable: false` is left out; on a name defined twice the one Claude runs is listed (a
    skill beats a command, a personal skill beats the project's). Picking one of ours runs it and
    sends nothing; picking a file's command writes `/name ` for the user to add arguments to and
    send (the CLI expands it, seen with `/team:review` over stream-json input). Codex prompts are
    not listed.
  - The CLI's own list (`AgentEvent::SlashCommands`, `slash_commands_event` in `claude_code.rs`):
    the `init` line's `slash_commands` (built-ins like `compact` and `context`, plugins' commands and
    skills, the folders' ones), minus `terminal_slash_commands` and the `__` internal ones, rides the
    thread as `ThreadEvent::SlashCommandsSet` into `ThreadState.slash_commands` (logged only when the
    list changes, since every run sends it) and `ThreadView.slashCommands`. The composer lists the
    names the app's own commands and the files' entries do not already have, last, with no
    description (`cliEntries`, note "Claude Code"). It is there once the thread has had a run; the
    launcher has none. Headless Claude answers `/compact` and `/cost` itself, so the built-ins work
    as a sent message. The list also settled how a skill is named: by its folder, not by the
    front matter's `name` (the CLI lists a `graphify` folder as `/graphify` though its file says
    `graphify-windows`), so `read_skills` ignores `name`.
  - Footer hint (`utils/composerHints.ts`, `CoderComposer.svelte`): the line under the composer
    lists a key only where it does something on that page (Shift+Tab with the mode chip, `@` with a
    folder, `/` with something to list, the model and permission shortcuts through
    `shortcutBus.canPerform`); the full line is the tooltip, for a window too narrow to show it.
  - Steer (`ThreadCommand::Steer`, `Effect::Steer`, `AgentRunService::steer_user`, RPC
    `agents_steer_user`): with a turn running, the message goes into the log at once (no queue
    entry, no new turn) and `Effect::Steer` writes it to the CLI's stdin. It is behind a new
    `ProviderCapabilities.steer`, on for Claude Code only, and `steer_user` refuses a provider
    without it before anything is logged; with no turn open it is a plain send, and while a stop is
    pending it queues (the turn is ending, and a line written to a dying process could open a turn
    the log does not know of). A write the process does not take closes the turn with the error
    (the same path as a failed `StartTurn`). The composer's second key is Ctrl/Cmd+Shift+Enter, and
    a bolt button beside Queue, shown while a turn runs and the thread's provider has `steer`
    (`AIComposerShell` `onSteer`, passed by `AgentSessionPanel`); Ctrl+Enter still queues.
    **Measured on Claude Code 2.1.333:** a `user` line written to stdin while a Bash tool call is
    running is folded into that turn (one `result`, the final reply followed it), not run as a
    second turn, so the hub's turn state stays right. Codex has `turn/steer` and Cursor and
    Antigravity refuse mid-turn input; none of them is wired.
  - Diff-line review comments (`DiffView.svelte`, `utils/diffLines.ts`, `utils/reviewComment.ts`,
    `state/reviewComments.svelte.ts`): the Git changes panel draws each file's diff as rows with
    old and new line numbers; clicking a row selects it, Shift+click extends the selection (never
    across a hunk header), and a box under the selection takes the comment (Ctrl+Enter adds, Esc
    cancels). A comment waits as a chip above the composer, keyed by the workspace folder both the
    panel and the composer know, and goes out with the next message: `CoderComposer` puts the
    comments (path, lines, the selected diff lines in a fence, the text) in front of the typed
    text, in the prompt itself, so every page's own send needs no change. `AIComposerShell`
    `hasContent` lets a message of comments alone be sent. Not for Portal's per-hunk
    Accept/Reject panel (`ChangesPanel`).
  - `agy models` (agy 1.5.28) prints `slug<TAB>name` per line; `list_models` parses it. It takes
    about 8 s, so it answers from a cache and refreshes in the background (the first launcher open
    after a start has no list, the next has it); a failure is logged and keeps the last list. The
    model chip (`modelLabel`, `ProviderModelPicker`) names an agent backend's model by its list
    label ("Gemini 4 Hydrogen (Medium)", "Sonnet") and falls back to the id for a typed one;
    the Agent Platform's catalog has ids only, so its chip keeps the id.
  - Attachments (`ProviderCapabilities.attachments`, `agents/attachments.rs`, `coder_save_attachment`,
    `utils/attachment.ts`, `CoderComposer.svelte`): the Plus button, and a paste or drop on the
    prompt (`AIComposerShell` `onFiles`; a paste that carries text stays a text paste), add a file
    as a chip above the composer. It is saved at once, as base64 over `coder_save_attachment` (cap
    `coder.exec`), to `<data dir>/attachments/<id>/<name>`, never the workspace (a checkpoint would
    see it and a revert would delete it); 20 MB at most, and a save removes the ones older than 30
    days. A failed save shows a toast, is logged, and leaves no chip. Send puts the typed text
    first, then `Attached files:` and one `@"<path>"` a file (so the sidebar title is what was
    typed); the feed and the queue read that block back (`splitAttachmentMessage`) and show names.
    The composer is keyed per thread in `AgentSessionPanel`, so a chip never goes to another one.
    **Measured on Claude Code 2.1.333 (haiku, stream-json, folder outside the cwd):** a `Read` of a
    file there is refused in the default mode ("haven't granted it") and works once the folder is
    `--add-dir`ed, so the service gives a backend with `attachments` `StartParams.add_dirs` (the
    attachments folder) and the adapter passes it. `@"<path>"` in a user message is expanded in
    place, no `Read` call, an image reaching the model as an image, with or without `--add-dir`
    and with spaces in the name; in a **steer** (a line written mid-turn) it is not expanded, the
    model reads the path with `Read`, which is why `--add-dir` stays. On for Claude Code only;
    Cursor, Antigravity, Codex and the Portal engine are not confirmed, so the capability is off
    and the composer shows no attach button (nor on a paired device without `coder.exec`; the
    panel reads `mobileConnection` caps as `unifiedThreads` does). Over HTTP (a paired device, the
    browser preview) a file is 4/3 of its size as base64, past axum's 2 MiB `/rpc` default at about
    1.5 MB, so `coder_save_attachment` has its own route in `daemon/mod.rs` with a body limit that
    fits a 20 MB file (`attachments::MAX_REQUEST_BYTES`); every other command keeps the default.
    The attachments folder is created when a run is started (`read_dirs`), since the CLI ignores
    an `--add-dir` that does not exist yet and never picks it up later. A thread whose first
    message is files alone is titled by their names (`session_title`), else "Attachments". A send
    the page refuses or that fails puts the files back as chips (`CoderComposer` `folded`).
  - **Session sidebar and pane picker** (after Claude Code's right-hand panel and its pane picker,
    with T3 Code's tab strip and "+" menu): the right sidebar (`CoderWorkspaceSidebar`, now `w-64`)
    is an overview in blocks (`CoderSidebarSection`): Environment (folder, path, branch), Panes
    (Changes, Browser, Files, Terminal, each with its key), Context (`CoderContextMeter`, for a host
    that reports usage: Portal and Claude Code), Changes (`+A −D`, Commit, the agent's pending list)
    and Terminals. Git status comes from the host (Portal) or, when the host passes none, from a
    query of its own (`queryKeys.coder.gitStats`, 10 s; a refusal such as "Not a known project" is
    logged once and shown, not retried). The workspace panel got a tab strip (`CoderPaneTabs`) with
    a "+" (`CoderPaneMenu`) that lists the same four panes. Keys: Ctrl+Shift+D / B / F and Ctrl+`
(Ctrl on a Mac too; Cmd+` is the system's window switch); each toggles, so a second press gives
    the room back to the chat (`openPane` with `toggle`). A pane that cannot open yet (no folder, no
    session for a terminal) says why instead of doing nothing (`paneBlockedReason`). In a pane
    narrower than 60rem the sidebar steps aside when a pane opens; its toggle brings it back.
    Not built, no data behind them: Claude Code's Servers, Connectors, Instructions, Memory and
    Remote Control blocks, and Background tasks beyond the terminals list.
  - **Usage and plan limits for Claude Code** (measured on CLI 2.1.333): the `result` line gives
    `AgentEvent::TurnStats` (thinking tokens of that turn from `usage.output_tokens_details`, the
    context as the input of the last entry of `usage.iterations`, the window from the
    `modelUsage` entry that cost most) and a `rate_limit_event` gives `AgentEvent::RateLimits`
    (`unifiedWindows.five_hour` / `seven_day`: utilization 0 to 1, reset in epoch seconds). The
    thread folds them into `ThreadUsage` (`thinking_tokens`, `context_tokens`, `context_window`,
    `rate_limits`; a repeat adds no log entry) and Claude Code reports `context_usage`. So the
    composer's ring and the sidebar's Context block light up from `contextUsageOf`
    (`agents/utils/threadUsage.ts`), a plan-limit chip ("5h 8% · 7d 69%", the reset in its
    tooltip, amber and red as it fills; a window that has reset is dropped) sits beside the cost in
    the header, and an idle thread shows "Thought · N tokens" under its last answer. There is no
    thinking block: headless stream-json sends the thinking text empty, so only the token count
    is shown. Left: Codex and Cursor report none of this.
- **Phase 6, built:** every item is in; the entries below are in the order they were built.
  - **Agent CLIs status** (2026-12-11; `agents/cli_status.rs`, `AgentBackend::status`, RPC
    `agents_backend_status` (cap `agents`), `AgentCliStatus.svelte` at `/settings/ai/agents`, under
    Settings › AI › Agent CLIs): per CLI, whether it is installed, where, which version, and
    whether it is signed in. Passive: `--version` and, for Claude Code, `claude auth status` (JSON),
    each under a 5 s timeout, probed side by side; no model call. Antigravity and Cursor report
    sign-in as unknown (`signed_in: null`, shown "Not checked", and read as ready): `agy` has no
    sign-in check that stays off the network, and Cursor's was not run against a real install. The
    page refetches on focus and on Refresh, keeps an answer 30 s, and leaves out `HIDDEN_BACKENDS`.
    **Run against the real CLIs** (`live_status_of_the_installed_clis`, `--ignored`): Claude Code
    2.1.333 signed in with claude.ai, `agy` 1.5.28, Cursor not found. Seen in the browser pane (error
    state against a daemon without the command, then with those three answers, no overflow at 420
    px); and on the dev daemon that carries the command (2026-12-11).
  - **Custom model ids** (2026-12-11; `agents/custom_models.rs`, RPC `agents_custom_models` (cap
    `agents`) and `agents_set_custom_models` (cap `agents.exec`, the id becomes a `--model`
    argument), `AgentModelIds.svelte` in each CLI's card on the same page): the user adds an id
    and an optional name per provider; they live in `agent-models.json` in the config folder (dev
    and release keep their own), at most 30 per provider, each checked by `check_model` as a launch
    is. `list_backends` appends them after the CLI's own models (its own entry wins on a repeat),
    so the launcher and an open thread's picker offer them with no frontend change. Portal does not
    ask the CLI whether an id exists (that costs a model call): the CLI reports an unknown one when a
    thread starts. A file that cannot be read or parsed shows as an error on the page (the form is
    hidden, so a save cannot overwrite it), is logged as a warning, and leaves the launcher on the
    CLI's own models. Run on the dev daemon: an id added on the page showed in the picker and its
    chip, a real Claude Code turn ran on a custom `claude-haiku-5-5`, Remove took it out of the
    list, an unsafe id and an unknown provider were refused server-side. Left: Antigravity's and
    Cursor's ids were not run against a live thread (only Claude Code's), and an id is not removed
    from a thread already started on it.
  - **Mid-thread provider switch** (2026-12-11; `agents/handoff.rs`, `ThreadCommand::SwitchProvider`,
    `ThreadEvent::ProviderSwitched { from, to, model }`, `ThreadState::handoff_from`,
    `AgentRunService::switch_provider`, RPC `agents_switch_provider` (cap `agents.exec`)): an idle
    thread (no turn running, nothing waiting on the user, an Error thread too) moves to another
    installed agent backend with the same thread id and messages. The new CLI has no memory of the
    conversation, so its first turn starts with a text transcript in front of the user's message:
    the first user message and the newest ones within 40,000 characters, tool calls as one short
    line, tool results cut to 200 characters, no reasoning, an omitted-count line between. It
    reaches the CLI only; the chat and the log keep the message as typed. `handoff_from` is set
    by the switch and cleared when the new backend reports a session of its own, so a first turn
    that fails or is stopped sends the transcript again with the next message, on a fresh start
    (`resume_session`) and on a run that stayed live (Antigravity, Cursor) alike. The switch ends
    the old process, writes the row (old backend session id tombstoned so the transcript import
    cannot resurrect it) and then the log, undoing the row if the log refuses. In the open thread
    the provider buttons beside the model chip offer the other installed backends, a confirm names
    what carries over, the feed shows a "Continued on <provider>" divider (never hidden by the
    verbosity filter) and the page moves to the new provider's. Usage (context ring, plan limits)
    is not reset. Run on the dev daemon with real CLIs: a Claude Code Haiku thread told a secret
    word, switched to Antigravity, and Antigravity answered it from the transcript; the follow-up
    showed as typed. Left: a model change on a provider with no `model_switch` (Cursor), switching
    back and forth under load, and the budget counts characters, not tokens.
  - **Fan-out** (2026-12-11; new domain `fanout/` in `portal-core` and `src-tauri/src/domains/fanout/`,
    migration 60 `fanout_groups` and `fanout_members`, RPC `fanout_inspect_repo`, `fanout_start`,
    `fanout_keep`, `fanout_discard` (cap `agents.exec`) and `fanout_list`, `fanout_get` (cap
    `agents.history`); frontend `src/lib/domains/fanout/` and the route `/ai/coder/fanout/<group>`):
    the user picks 2 to 4 models and one prompt. The app makes one git worktree per model from the
    same commit (`<repo>/.portal-worktrees/fanout-<id>/<provider>-<model>`, branch
    `portal/fanout-<id>/<provider>-<model>`; the same model twice gets `-2`), starts one agent CLI
    thread in each with the same prompt (each in its provider's "accept edits" mode where it has
    one, shell commands still ask), and shows the diffs side by side with `GitChangesPanel` per copy.
    The domain holds the run service and the coder's worktree helpers, so `agents` stays free of
    `coder`. It is all or nothing: the rows are written first, then the worktrees, then the runs, and
    a copy that cannot start takes the others down (threads, worktrees, branches), the error naming
    its model. `.portal-worktrees/` is hidden through the repository's local `info/exclude`, never a
    tracked file. The copies come from a commit, so uncommitted files are not in them: the launcher
    says how many, and the compare page keeps saying it. **Keep** leaves a copy's branch, worktree and
    thread alone (with "discard the others" in one step); **Discard** stops the run, deletes the thread,
    removes the worktree (`--force`, retried: the thread's own end-of-turn checkpoint can still be
    running git in it) and deletes the branch, each step safe to repeat; a copy that cannot be removed
    stays with its error and a Retry. The group disappears once every copy is kept or gone. Nothing is
    ever merged for the user: a kept copy shows its branch. The launcher's "Compare models…" opens a
    dialog seeded with the folder and the typed prompt; the compare page is capped on an ultrawide and
    stacks on a narrow window. A reviewer pass found and had fixed: a copy the user kept could be
    discarded by id, a half-discarded copy could be kept, a delete could race the run's last
    write, the branch and path of a row are fenced before anything is removed, and the launcher
    dialog could be closed under a running start. Run on the dev daemon with real CLIs on a
    throwaway repository: Claude Code Haiku and Antigravity each added their own `notes.txt` in their
    own worktree, both diffs showed side by side, and "Discard all" left the repository with only
    `main`, no `.portal-worktrees`, no threads and no group row. Left: Cursor and Codex copies were
    not run; "Keep" and "Keep, discard others" were seen only in Rust tests (not in the app); a
    second start can wait on the 10-run limit if it races another (the check before it can be
    beaten); a model id cannot be typed in free text in the dialog (the provider's list, custom ids
    included); the launcher button is hidden on the mobile shell.
  - **ACP adapter** (2026-12-11; `agents/acp.rs`, `agents/acp_agents.rs`): one adapter runs every agent
    the user registers by command in Settings › AI › Agent CLIs › "Other agents (ACP)"
    (`AgentAcpAgents.svelte`; list in `acp-agents.json`, ids `acp-<name>`, read fresh on each use).
    It was written against a real `agy acp` 1.5.28 (`agy` answers ACP, which is what was missing
    before): `initialize`, `session/new`, `session/prompt`, `session/cancel`, `session/request_permission`
    (an agent's request id can be a string), `session/resume` or `session/load` (replay dropped),
    `session/set_mode`, `session/set_model` and `session/set_config_option`. It declares no `fs` and no
    `terminal` capability, so the agent uses its own tools. A tool is shown from the protocol's
    `kind`, `title`, `rawInput` and `locations`, never from one agent's tool names. Permission modes,
    models and efforts (`thought_level`) are what the agent said in its last `session/new`, kept by
    agent id in `acp-offers.json` in the config folder, so they appear after its first run or after
    "Check" (which starts the agent in a temp folder, no model call) and stay over a restart. A
    thread resumes in the mode its log says, launch mode included, or does not start
    (`AgentBackend::resume_mode`, `mode_to_set`): before 2026-12-11 a resume after a restart dropped
    a mode it did not know, and a Plan thread could write files. Tested from the replayed real
    traffic in `agents/fixtures/` (26 unit tests) and by an `--ignored` live test
    (`cargo test --lib -- --ignored live_acp`): a turn through the adapter on `agy acp`, then the same
    session taken back in a fresh process, which remembered its answer and replayed nothing. The
    commands are `agents_acp_agents`, `agents_set_acp_agents`, `agents_check_acp_agent`, all
    `agents.exec` (a list of programs this app runs, and a command may carry a token), and a
    command or argument holding `& | < > ^ % " \`` or a control character is refused. Left: no
agent other than `agy`has been run (Gemini CLI, OpenCode and Goose are not installed here); the cost is not shown (ACP reports tokens); images and attachments are
not sent;`fs`and`terminal` client methods are not offered.
  - Left in Phase 6: nothing built is missing; see the "Left" notes above.

Phase 1 comes first because phases 2-6 all read thread state, and that state has to live on the
hub before a second client can use it. Phases 3 and 4 are independent (adapters vs git module)
and can run in parallel after 2.

## Where we were (2026-11-27, before Phase 1 landed)

This section and the pain points below describe the tree the plan was written against. For the
current state see the Status section above.

Two stacks share one frame (`CoderShell.svelte`):

- **Portal engine**: `/ai/coder` → `CoderPanel` → `state/coderSession.svelte.ts` (1489 lines) →
  `PCORE/coder/service.rs` (2792 lines) → agent-platform SSE `POST /api/v1/coder/chat/stream`.
  Tools run on the host (`coder/tools.rs`). Has agent modes, permission modes and rules,
  mid-session model switch, queue, retry/edit, sub-agents, multitask, per-hunk accept/reject.
- **CLI agents**: `/ai/coder/[backend]` → `AgentsWorkspace` → `PCORE/agents/service.rs` →
  `AgentBackend` adapters `claude_code.rs`, `codex.rs`, `cursor.rs` → normalized `AgentEvent`
  (`agents/events.rs`) → `agents/utils/eventsToMessages.ts` → the same `CoderFeed`.

Portal is already a hub: all commands are reachable over `POST /rpc/*` and every event over the
`GET /events` WebSocket (`src-tauri/src/daemon/`), with pairing and per-device caps. The Coder
does not use that well yet:

- Portal-engine events carry no sequence number (`coder/service.rs` has none) and only go out
  live. A client that opens a thread mid-turn misses everything before it. A lagging client gets
  `events://lagged` and resumes at the present (`daemon/mod.rs:702`), with no way to catch up.
- Thread runtime state lives in the client: the follow-up queue (`messageQueue`), the partial
  streaming text and the running flag are fields in `coderSession.svelte.ts`. Reload the webview
  or open the thread on a phone and they are gone or different.
- Two clients can both act: approve twice, send twice. Nothing deduplicates commands.
- The CLI-agents stack is halfway there: per-run `seq`, a ring buffer, the `agent_events` table and
  `agents_get_events` catch-up (`agents/service.rs:99-132`).

UX pain points:

- Provider is a route tab (`src/lib/config/agents-tabs.ts` `engineTabsFor`), so threads are split
  by engine and you pick the engine before you pick the work.
- `agentCapabilities(_backend)` (`config/capabilities.ts:36`) returns one stripped set for all
  three CLIs: no permission modes, no changes, no retry, no queue, model fixed at launch. The
  adapters already take a permission mode at start (`codex.rs:129` `policy_for_mode`), so the UI
  under-reports what they can do.
- CLI threads get no agent diff: `AgentsWorkspace.svelte:296-298` passes `changes={[]}`.
- Claude `list_models` returns empty (`claude_code.rs:62-68`), so its model is free text.
- QA-085: switching engine does not retarget an existing thread.

## What to take from T3 Code

| T3 Code                                                                   | take? | where               |
| ------------------------------------------------------------------------- | ----- | ------------------- |
| Server-authoritative threads: clients render projections, never own state | yes   | Phase 1             |
| Event log + projections committed in one transaction; replay after a gap  | yes   | Phase 1             |
| Pure decider (`command → events`) with side effects run after commit      | yes   | Phase 1             |
| Command ack = intent committed; one result even when two clients act      | yes   | Phase 1             |
| Queue and approvals held on the server; approve from any device           | yes   | Phase 1             |
| Provider + model picker in the composer, grouped by provider              | yes   | Phase 2             |
| "Working" section in the thread list (running, waiting on approval)       | yes   | Phase 2             |
| Typed capabilities per provider; UI never branches on provider name       | yes   | Phase 3             |
| Never emulate a missing permission mode; plan mode only if it emits plans | yes   | Phase 3             |
| Turn checkpoints as hidden git refs → diff and revert for any provider    | yes   | Phase 4             |
| Diff sources: this turn / uncommitted / vs base branch                    | yes   | Phase 4             |
| Queue vs Steer follow-ups while a turn runs                               | yes   | Phase 5             |
| Tool-call verbosity: All / Hide successful / Zen                          | yes   | Phase 5             |
| Select diff lines → review comment → composer chip                        | yes   | Phase 5             |
| `@` files, `/` commands, attachments, Ctrl+K thread palette, shortcuts    | yes   | Phase 5             |
| Generic ACP adapter (one adapter, many agents)                            | yes   | Phase 6             |
| Switch provider mid-thread via budgeted history handoff                   | yes   | Phase 6             |
| One prompt → several models, one worktree each                            | yes   | Phase 6             |
| Effect RPC transport, 35-package split                                    | no    | `/rpc` + `/events`  |
| Bounded replay window                                                     | later | if a log grows big  |
| Snooze / settle lifecycle, PR watcher that wakes the agent                | later | own tasks if wanted |
| Multi-account provider instances (`CLAUDE_CONFIG_DIR` per instance)       | later | only if needed      |

## Phase 0 — clear the deck

Land #1836 (sidebar star/reorder/delete, uncommitted in the tree now) and #1845. Phase 2
rewrites the same files: `ProjectWorkspaceList`, `utils/sessionList.ts`, `state/coderUi.svelte.ts`.

## Phase 1 — server-owned threads, one replayable event log

Detailed design and slices (#1925-#1935): [CODER_THREAD_LOG_DESIGN.md](CODER_THREAD_LOG_DESIGN.md).
Where it differs from the bullets below (normalised vocabulary instead of "`AgentEvent` plus
variants", a startup importer instead of a one-off migration, no receipts table), the design wins.

The foundation. Every client (desktop webview, Portal Mobile's shell, a browser over the daemon)
renders the same thread from the hub, joins mid-turn, and catches up after a gap.

1. **One append-only thread log for both stacks**: `(thread_id, seq, kind, payload, command_id,
at)`, `seq` per thread. Vocabulary = `AgentEvent` plus the Portal-only variants (file
   change / hunk, sub-agent, multitask, mode and permission changes, queue changes, approval
   decided-by). Token deltas stay live-only, not persisted; the projection holds the current
   partial message so a late joiner sees it.
2. **Projections in the same DB transaction** as the append: thread summary (provider, model,
   project, status running / waiting / idle / error, pending approval, last activity, title) and
   the message list. Projections are the source of truth. Existing `coder_thread` rows and agent
   sessions are migrated once into projections (history read-only, no synthetic replay).
3. **Snapshot + catch-up**: `coder_thread_snapshot(id)` returns the projection at `seq` S. The
   client subscribes to `coder://thread-event {thread_id, seq, event}`; on a gap, a reconnect or
   `events://lagged` it calls `coder_thread_events_since(id, seq)`. One TS reducer applies events;
   the desktop and mobile shells share it because they run the same frontend.
4. **Commands carry a client `command_id`**; the hub dedups it (receipt stored with the event).
   Approvals resolve first-wins; the second client gets "already resolved", and the event says
   which device decided.
5. **Runtime moves to the hub**: follow-up queue, pending approvals, running state. The
   `coderSession.svelte.ts` store shrinks to view state plus the reducer.
6. **Shape**: pure `decide(&ThreadState, Command) -> Result<Vec<ThreadEvent>>` and
   `apply(&mut ThreadState, &ThreadEvent)`. Side effects (spawn or message the provider, run a
   host tool, git checkpoint, notification) run after commit and feed results back as commands.
   One writer per thread (a per-thread task owning its state) so two clients never interleave.
7. **Remote**: nothing new in transport. Everything goes over `/rpc` + `/events` with pairing and
   caps; `coder_approve` and the other write commands are already in the sensitive set
   (`src-tauri/src/rpc.rs:341`). A thread entering "waiting on approval" raises a notification
   (the existing inbox) so a phone can act on it.

Done when: reload the webview mid-turn → identical thread, queue intact; a second client (browser
over the daemon, or Portal Mobile) opens the same thread mid-turn and catches up, including after
a forced `events://lagged`; approve from both → applied once, the loser told; Rust decider/apply
tests and vitest reducer replay tests (events in → state out) for both stacks.

## Phase 2 — one thread list, provider in the composer

- `/ai/coder` shows one sidebar served from the Phase 1 thread-summary projection (one RPC over
  both stacks, so a phone gets the same list), grouped by project (#1836's grouping), provider
  badge per row, **Working** section on top (running, or waiting on an approval / ask-user).
- The new-thread composer gets a provider + model picker grouped by provider: Portal catalog +
  `agents_list_backends` + each backend's `list_models`. The provider is fixed at first send
  (switching comes in Phase 6).
- Selecting a row mounts the matching body inside the one `CoderShell`. Engine tabs go; a provider
  filter chip replaces them. Overview stays as a page, linked from the sidebar.
- `/ai/coder/[backend]` and existing deep links (`sessionPath`) redirect into the merged page.

Done when: one list on desktop and mobile shell; a Claude, a Codex and a Portal thread started
from the same composer; old deep links still open; `pnpm check && pnpm lint`.

Built 2026-12-09; Status says what was seen in the app and what was not.

## Phase 3 — honest per-provider capabilities

- Add `AgentBackend::capabilities()` returning a ts-rs `ProviderCapabilities`; it replaces the TS
  stub in `config/capabilities.ts`. The Portal engine reports its own set. Capabilities travel in
  the thread snapshot so every client renders the same controls.
- Fill in what each CLI really supports:
  - **Claude Code**: permission modes default / acceptEdits / plan / bypassPermissions; switch
    mid-session over stream-json `control_request` (we already send `interrupt` that way,
    `claude_code.rs:277`; `set_permission_mode` / `set_model` need checking against the installed
    CLI). Model list = aliases (default, opus, sonnet, haiku) plus custom ids.
  - **Codex**: approval + sandbox already mapped (`policy_for_mode`); models from RPC; reasoning
    effort; per-turn overrides on `turn/start` (check the params).
  - **Cursor**: whatever `cursor-agent` flags allow; otherwise stays launch-only.
- The UI reads capabilities only: permission chip, model picker (catalog vs launch-only), effort
  picker, plan mode only where the provider emits plans. A stored mode the provider does not
  offer falls back to its default; nothing is emulated.

Done when: Claude permission mode and model switch mid-thread in the real app; a capabilities
unit test per adapter.

## Phase 4 — diffs for every provider (git checkpoints)

- Rust, next to `coder/git_status.rs` / `diff.rs`: at turn start and at turn end, write a
  checkpoint without touching the branch or the user's index — temp `GIT_INDEX_FILE`,
  `git add`, `write-tree`, `update-ref refs/portal/checkpoints/<thread>/<turn>-start|-end`.
  It is a Phase 1 side effect; the ref lands in the log as an event, so every client sees it.
- Diff view gets a source picker: **This turn** / **Uncommitted** / **vs base branch**. Reuses
  `ChangeHunk` rendering.
- **Revert turn** restores files from the turn-start ref. Files only; the conversation is rewound
  only where a capability says the provider can, and the UI says "files only" otherwise.
- Portal's per-hunk accept/reject stays (a Portal capability).
- Refs are deleted with the thread.

Done when: a Claude or Codex turn shows its own diff and revert restores the tree; Rust tests on
a temp repo (checkpoint, diff, revert, untracked files, HEAD and index unchanged).

## Phase 5 — shared composer and feed polish

- Follow-ups while running: **Queue** (held on the hub, sent at turn end) or **Steer** (sent now,
  where the provider accepts mid-turn input). Ctrl+Enter does the other one.
- Feed verbosity setting: All / Hide successful / Zen. Approvals, questions and errors always
  show. A filter in `utils/feedBlocks.ts`.
- `@` file mentions (from `list_dir`), `/` commands (provider commands + ours), image and file
  attachments where the capability allows.
- Select diff lines → review comment → composer chip → sent as one message (needs Phase 4).
- Ctrl+K palette over threads (title, project, branch, message text). Check whether an existing
  palette (`k8s-navigation/components/CommandPalette.svelte`) can be lifted first.
- Shortcuts: model picker, permission picker, new thread, jump to Working.
- Thinking and usage / limit display the same across providers: built for Claude Code as the
  thinking token count (no blocks, the CLI sends no thinking text), the context ring and the plan
  limits; see "Usage and plan limits" under Phase 5 in the status list.

## Phase 6 — more providers, cross-provider moves

- **Built ahead of the rest of the phase (2026-12-10):** `agents/antigravity.rs`, the adapter for
  Google's Antigravity CLI (`agy`, which replaced the Gemini CLI), written from its docs and
  then run against a live signed-in `agy` 1.5.28 (two-turn `live_turn_then_resume`, an `--ignored`
  test). One process per turn, prompt on stdin as stream-json, `--conversation` to resume,
  permission mode and model changeable between turns, no approvals. Measured modes: no flag runs
  shell and writes freely ("Full access", opt-in), `accept-edits` writes and blocks the shell (the
  default), `plan` changes nothing. Headless tools seen: `read_file` / `write_file` (`Path`),
  `run_command` (`CommandLine`); other names show as a fallback. Codex stays
  built but is kept out of every picker (`HIDDEN_BACKENDS` in `src/lib/config/agents-tabs.ts`);
  Cursor stays registered and offered.
- `agents/acp.rs`: a generic Agent Client Protocol adapter (JSON-RPC over stdio), strictly to
  spec, no per-agent hacks. Brings Gemini CLI, OpenCode, Goose and others, registered by command
  in settings. Tests from replayed real runs, like the existing adapters (`codex.rs:695`).
- Provider settings: detected / version / signed-in per backend (passive; `detect()` exists),
  custom model ids.
- Switch provider or model mid-thread: start the new backend session seeded with a budgeted
  transcript handoff (no reasoning or raw tool state), recorded as an event in the same thread.
  Fixes QA-085.
- Fan-out (built, see Status): pick several models → one thread + worktree each, same prompt, diffs
  side by side. Builds on `coder/worktree.rs`, not on multitask (that is Portal-engine only).

## Phase 7 — decide later: Portal engine as an `AgentBackend`

After Phase 1 both stacks already write one log and share one reducer, so this is narrower than
before: whether the Portal engine becomes one more `AgentBackend` (`agents/portal.rs` wrapping the
agent-platform loop) so there is a single provider seam on the Rust side too. Host tool
execution, sub-agents, multitask and hunks would move behind it. Only worth it if keeping two
producers of the same events is what slows changes down.

## Open decisions (owner)

1. Engine tabs: remove (badge + filter chip instead) or keep as filters? Plan assumes remove.
2. Phase 7: defer (plan assumes) or commit now?
3. First ACP agents to target: whichever are installed and signed in here.

## Risks and unknowns

- Phase 1 migration: existing `coder_thread` message blobs and `agent_sessions` must map into the
  new projections without losing history. Plan: one-way migration, old tables kept until it has
  run on real data.
- Large tool output in the log: store big payloads once (truncated in the event, full body
  fetched on demand) so snapshots stay small for a phone.
- How a phone is woken for an approval: check what Portal Mobile supports today
  ([PORTAL_MOBILE.md](PORTAL_MOBILE.md)) before Phase 1 step 7.
- Claude CLI `set_model` / `set_permission_mode` control requests: verify on the installed CLI
  before building Phase 3 UI on them.
- Codex `turn/start` per-turn overrides: verify.
- Checkpoint cost on large repos (`git add -A` into a temp index walks the tree): measure on the
  biggest project; skip large untracked files past a size cap if needed.
- ~~Steer on Claude: a user line sent mid-turn may just queue inside the CLI; check.~~ Checked
  (2026-12-10, CLI 2.1.333): it joins the running turn. See Phase 5.
- Neither app was looked at visually for this plan. It comes from our code and T3 Code's docs and
  source, not from screenshots.
