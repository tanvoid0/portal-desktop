# Portal Desktop

Tauri 2 desktop app.

- **Backend:** Rust — `src-tauri/` (thin command layer) + `src-tauri/portal-core/` (domain logic, SeaORM migrations).
- **Frontend:** SvelteKit + **Svelte 5 (runes)** + TypeScript — `src/`. Tailwind 4 + **shadcn-svelte** UI.
- Frontend talks to the backend over Tauri `invoke`, never HTTP.

## Commands

```bash
pnpm check        # svelte-check (type + a11y) — part of the pre-push gate
pnpm lint         # prettier --check + eslint + shadcn-ui check
pnpm format       # prettier --write
pnpm tauri:dev    # run the full app (Rust + webview)
pnpm dev:web      # the same, with no window: vite + the backend, UI in a browser
pnpm gen:types    # regenerate TS types from Rust (scripts/gen-types.mjs)
pnpm release:install  # build the release and install it over the per-user install (see below)
```

Rust: `cargo check` / `cargo test` / `cargo clippy` from `src-tauri/`.

A browser on `localhost:1420` is the desktop UI on the dev daemon's data while that daemon is up. It is a real browser client, not a faked Tauri: `$lib/backend` picks HTTP there and Tauri IPC in the window (see [docs/INVOKE_ARCHITECTURE.md](docs/INVOKE_ARCHITECTURE.md)). **Being on localhost grants nothing** — each run writes a secret to `daemon.json` and `vite.config.ts` adds it to calls it forwards, after checking they came from its own page and that the backend on the port really is Portal. Another page on another localhost port is refused, by the dev server and by the daemon. Desktop-only features degrade rather than break: `$lib/host` gives each one a browser answer (a path field instead of the native folder picker) or hides it, and `backend.can()` hides the controls behind commands a browser cannot reach (49 are `local_only`). With no dev daemon the browser shows one waiting screen and opens by itself once `pnpm tauri:dev` (or `pnpm dev:web`) is up (`dev-app-gate.svelte`).

`pnpm dev:web` is that same dev instance with **no window**: `PORTAL_HEADLESS=1` empties Tauri's window list, so vite, the database, the daemon on 18421 and every service come up and the UI is whatever browser you point at `localhost:1420`. Two consequences, both deliberate: the window's IPC transport is simply absent, so the 49 `local_only` commands answer `desktop_only` to everyone (`backend.can()` already hides their controls); and a vault-gated command fails at once with `Vault is locked` instead of waiting two minutes for an unlock dialog nobody can see — `TauriVaultPrompter` asks whether a webview window is visible before it emits `vault://unlock-requested`. Use `pnpm tauri:dev` when you need the window or the vault. If the daemon restarts mid-session, calls that never reached it wait up to two minutes and are sent again, and the page refetches everything when the event socket is back, so it never shows a gap.

**Before calling frontend work done: `pnpm check && pnpm lint`.** Both must pass.

## Zero warnings

A warning fails the gate: `pnpm check`, `pnpm lint`, and on push `cargo clippy --all-targets -- -D warnings` (`src-tauri/` and `portal-core/`, which is not a workspace member). Write it clean the first time:

- **Reading a prop or state once, at init** (form draft, one-off setup): `untrack(() => prop)`. A value that should follow it: `$derived`. Never bare `let x = $state(prop)`.
- **No `any`:** the domain's type, or `unknown` and narrow.
- **No unused imports, variables or Rust items** kept "for later". `_name` for one that must exist; `catch {` when the error is unused.
- **Clickable means `Button`**, not a `div` with `onclick`.
- **Rust:** don't `&` something that is already a reference; snake_case fields, with `#[serde(rename)]` for the wire name.
- **Silencing** (`eslint-disable`, `svelte-ignore`, `#[allow]`) only where the rule is wrong, with the reason beside it.

---

## Frontend is Svelte 5 runes. Not Svelte 4. Not React.

This is the #1 source of wrong output. Match the existing code (see `src/lib/domains/projects/components/ProjectCard.svelte` for a clean reference).

**Props** — `interface Props` + `$props()`, with callback props. No `export let`, no `createEventDispatcher`:

```svelte
<script lang="ts">
  interface Props {
    project: Project;
    onEdit?: (p: Project) => void; // callbacks, not dispatched events
  }
  let { project, onEdit = () => {} }: Props = $props();
</script>
```

**State / derived:**

- `let open = $state(false);`
- `const label = $derived(expr);` — single expression.
- `const rows = $derived.by(() => { ... });` — when you need a block body.
- **NEVER `$derived(() => ...)`** — that stores the _function_, memoizes nothing, and re-runs at every read. Enforced by the `portal/no-derived-closure` eslint rule. Use `$derived.by` for a body, `$derived(expr)` for an expression.

**Other runes idioms:**

- `ref = $bindable(null)`, `bind:value`, `bind:open` for two-way binding.
- Children via snippets: `{@render children?.()}`, not `<slot>`.
- DOM events are plain attributes: `onclick`, `oninput` — **not** `on:click`.
- Side effects: `$effect(() => { ... })`. Don't load data at module top level (see data rules).
- Shared reactive state lives in `*.svelte.ts` files using runes, not `writable()` stores.

When unsure about a rune, check the Svelte 5 docs (links at the bottom) — do not guess Svelte 4 syntax.

**The Svelte 4 forms above are lint errors, not advice.** `portal/no-legacy-syntax` fails `pnpm lint` on `export let`, `on:click`, `$:`, `<slot>`, `<svelte:fragment>` and `<svelte:component>`; `no-restricted-imports` fails on `createEventDispatcher`. `writable()` for server data is the one convention still left to review, since it is not decidable from the syntax.

---

## UI: use shadcn-svelte primitives

Interactive controls come from `$lib/components/ui/*`. **Raw `<button>` / `<input>` / `<textarea>` / `<select>` / `<label>` in app code is a lint error** (`portal/no-raw-ui-elements`).

| Need       | Use                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------- |
| Button     | `{ Button } from '$lib/components/ui/button'`                                                     |
| Text field | `{ Input }`, `{ Textarea }`, `{ Label }`                                                          |
| Select     | `import Select from '$lib/components/ui/select.svelte'` (wrapper — takes `options`, `bind:value`) |
| Toggle     | `{ Checkbox }`, `{ Switch }`, `{ Toggle }`, `{ ToggleGroup }`                                     |
| Overlay    | `{ Dialog }`, `{ Sheet }`, `{ AlertDialog }` — never a hand-rolled `fixed inset-0 z-50` div       |
| Layout     | `{ Card }`, `{ Table }`, `{ Badge }`                                                              |

Rules:

- **Compose on top of `src/lib/components/ui/`** rather than changing it — those are mostly vendored shadcn-svelte primitives. Editing one to fix a warning or bug is fine; `shadcn add` output has to pass the gates too.
- Imports use `$lib/...`, never `@/...`.
- Icons: FontAwesome via unplugin-icons, `import X from '~icons/fa6-solid/<name>'` (see `shell/nav-icon.svelte`); no lucide in app code. Tech/brand logos: `TechIcon` / `devicon`.
- Toasts: `import { toast } from '$lib/utils/toast'`.
- Confirm dialogs: `confirmAction()` or `AlertDialog`, never raw `confirm()`.
- Styling: Tailwind + semantic tokens (`bg-primary`, `text-muted-foreground`, `bg-destructive`), `cn()` from `$lib/utils`, `tv()` (tailwind-variants) for variant APIs.

**List / management pages** use the shared shell in `$lib/components/shell`: `PageHeader`, `PageStats`, `PageFilters`, `PageLoading`, `PageError`, `PageEmpty`. See `.cursor/rules/page-shell-conventions.md` for the standard page skeleton.

---

## Responsive: design for the narrow window and the ultrawide monitor, not just your laptop

This is a desktop window the user resizes and puts on any monitor — not a fixed-size canvas. Before calling a page or component done, check both ends:

- **No fixed-width columns/panels without a breakpoint.** A `grid-cols-[16rem_1fr]` or a bare `w-96`/`w-[220px]` rail that never stacks or collapses breaks on a narrow window. Use a responsive prefix (`md:grid-cols-[...]`, `grid-cols-1 md:grid-cols-[16rem_1fr]`) or route it through `ResponsivePanel` (`$lib/components/shell/responsive-panel.svelte`), which already collapses to a Sheet below 768px.
- **Content needs a max-width cap, or it stretches edge-to-edge on an ultrawide monitor.** Use `PageContainer` (`$lib/components/shell/page-container.svelte`) — its `full` variant is capped via `--content-max-width-full`; reach for `readable` on text-heavy pages. Don't skip `PageContainer` or use the bare Tailwind `container` class (Tailwind 4 has no breakpoint config for it here — it just resolves to 100%).
- **No raw `w-screen` / unclamped `100vw`.** If you need viewport-relative sizing, clamp it (`min(100vw-2rem, 46rem)`), matching the pattern already used in `CatalogModelSelect.svelte` / `ProjectCombobox.svelte`.

---

## Data flow (frontend ↔ Rust)

1. **Call:** a domain `api/*.ts` wraps the command, through the one client:
   ```ts
   import { invoke } from '$lib/backend';
   const raw = await invoke<unknown>('get_all_projects');
   ```
   The name must be one of `src/lib/backend/generated/commands.ts` (written by
   `pnpm gen:types` from the Rust registry), so a typo fails `pnpm check`. A
   failure throws a `BackendError` with a `code` — the same code on either
   transport. **Never import `@tauri-apps/*`** outside `src/lib/backend/ipc.ts`
   and `src/lib/host/tauri.ts`; `portal/no-tauri-imports` fails the lint. Native
   features go through `$lib/host`, never a `plugin:*` call of your own.
2. **Normalize:** Rust returns snake_case; map it in `utils/normalize*.ts` to the TS shape.
3. **Cache:** server state goes through **TanStack Query** (`@tanstack/svelte-query`) — query keys in `src/lib/domains/shared/query/keys.ts`, client in `.../queryClient.ts`. **Do not add new `writable()` stores for server data.**
4. **Types:** shared types live in `types/`; Rust-generated ones in `generated/` (regenerate with `pnpm gen:types`).

**Vault-gated commands.** The vault read is gated in Rust: `VaultSession::require_key().await` (not `key()`) is the only way a command gets the master key. When locked it emits `vault://unlock-requested`; `VaultGate` shows the cancellable unlock dialog and answers via `vault_unlock_settled`. Unlocked → the command continues; cancelled / 120s unanswered → `CredentialError::VaultLocked` ("Vault is locked"), which the caller must handle — nothing fails silently.

- Use `CredentialService` (or `require_key`) for anything touching vault data; it prompts with no extra wiring. Never call `key()` in a command path, and never hold a DB transaction or lock across the call — it can wait on the user.
- `peek_key`/`peek_value` deliberately never prompt (background drift checks); UI that wants a prompt there calls `vaultGate.ensureUnlocked()` (see `ProjectEnv.svelte`).
- Keep the `Vault is locked` text; the UI matches on it to show an unlock button.

Never load backend data at module import time — load in `onMount`/`$effect` or via a Query. Full detail: `.cursor/rules/data-loading-conventions.md`.

---

## Domain structure

Frontend is domain-driven: `src/lib/domains/<domain>/` with `components/`, `api/`, `services/`, `queries/`, `types/`, `utils/`, `generated/`, `state/` (`*.svelte.ts` runes), `stores/` (mutations only). Cross-domain primitives in `src/lib/components/`.

Backend mirrors it: `src-tauri/portal-core/src/domains/<domain>/`.

---

## Detailed conventions (read the relevant one before working in that area)

These are the source of truth — this file summarizes them:

- `.cursor/rules/shadcn-ui.mdc` + `.cursor/rules/shadcn-component-conventions.md` — UI mappings, Button variant patterns, allowed exceptions.
- `.cursor/rules/page-shell-conventions.md` — page skeleton, theme, navigation.
- `.cursor/rules/data-loading-conventions.md` — TanStack Query, TTL cache, the `getList`/`[]`-is-truthy trap.
- `docs/development/SHADCN_COMPONENT_AUDIT.md` — per-file migration status.

## The shared daemon (port 18420)

The **installed release's** daemon on loopback port 18420 is the one shared task-board backend for every project on this machine — not a per-session instance. Every session/agent must talk to that single running Portal, never assume it owns one. To bring it up, run `pnpm portal:ensure` (idempotent, lock-protected, safe to call from multiple sessions at once): it launches the installed release (`%LOCALAPPDATA%\Portal Desktop\portal_desktop.exe`, or `PORTAL_EXE`), never a build from this repo. `tauri-plugin-single-instance` is the hard backstop: one release process and one dev process at most.

## Installing a new release build

`pnpm release:install` builds the working tree, closes the installed Portal, runs the NSIS installer and relaunches Portal if it was running (`--build-only` stops after the build, `--dry-run` prints the plan). It handles the per-machine problems: the `I:` cargo dirs fall back to `<repo drive>:\build\cargo`, and with no updater signing key it turns `createUpdaterArtifacts` off. `pnpm release:status` shows the installed commit against HEAD.

Git hooks (`.husky/post-commit`, `post-merge`, `post-rewrite`) watch `main`. By default they print a one-line notice when the installed build is behind HEAD (docs-only commits and rebases that change no code don't count). `pnpm release:auto on` makes them install in the background instead (log: `~/.portal-desktop/release-install.log`); a failed attempt is shown on the next commit. Installing restarts the shared daemon on 18420, which is why auto-install is off until asked for. It no longer touches a dev build's `agent-platformd`: the installer stops only the one at the install path, and the two channels no longer share a port. A staged restore (`portal_desktop.db.restore-pending`) blocks the relaunch.

## Logs: read them before guessing

Each build keeps one log, JSON lines in `<data dir>\logs\portal.jsonl` (dirs under "Dev and release never share data"), rolled at 5 MB. In it: the `log_*!` macros, every `println!` / `eprintln!` in both Rust crates, panics, failed `/rpc` calls, and the webview's `console.error` / `console.warn`, uncaught errors, toasts and `logger` calls. The `/logs` page tails it live.

To debug the installed release or a dev build, use the crew MCP `logs` tool (`build: "release" | "dev"`, `search`, `level`, `since`, `last_run`). It reads the files, so it works when the app is down.

Credentials are redacted on the way in (`portal-core/src/utils/logger.rs`), which is a safety net, not a licence to log them.

## Keep the Portal MCP in sync

The `portal` MCP (`mcp__plugin_crew_portal__*`) is a thin client of this app's `/rpc/<command>` surface (`#[portal_rpc_macro::rpc]` commands). Source: `D:\projects\production\ai\plugins\crew\mcp\portal.js` (outside this repo). Agents only see what it exposes, so drift here silently breaks or blinds them.

**In the same task, update the MCP when you:**

- **Add a feature** an agent could usefully drive or read (a new domain, command, or `#[rpc]`): add a tool or extend one in `portal.js`. Skip vault/credential, terminal, and interactive-only flows unless there's a clear reason. Say in the task notes if you deliberately leave it out.
- **Change an existing RPC** the MCP calls: rename or remove a command, change params or the return shape, or change a status/enum value. Grep `portal.js` for `rpc('<command>'` and fix every caller. Rename = break.
- **Change task semantics:** the `tags` conventions (`note`, `session:<id>`), the title length cap, project linking (`resource_type`/`resource_id`), or status values. `portal.js` encodes these.

**Then ship it:** the installed plugin is a snapshot. Bump the version in `.claude-plugin/plugin.json`, run `claude plugin update crew@<marketplace>`, restart. Verify with one real tool call against the running release daemon (18420), not just a syntax check. A dev build (18421) is not what the MCP talks to.

Mention the MCP change (or "no MCP impact") in the task's closing note.

## Dev and release never share data

Debug builds (`pnpm tauri:dev`, `cargo build`) run as `com.tanvoid0.portal-desktop.dev` — decided by `app_paths::DEV` (`cfg!(debug_assertions)`), not by a script, so nothing can forget it:

|                  | release (`pnpm tauri:build`, installed)       | dev (any debug build)                            |
| ---------------- | --------------------------------------------- | ------------------------------------------------ |
| data dir (DB)    | `%APPDATA%\com.tanvoid0.portal-desktop`       | `%APPDATA%\com.tanvoid0.portal-desktop.dev`      |
| config dir       | `%APPDATA%\portal_desktop`                    | `%APPDATA%\portal_desktop-dev`                   |
| WebView2 storage | `%LOCALAPPDATA%\com.tanvoid0.portal-desktop`  | `%LOCALAPPDATA%\com.tanvoid0.portal-desktop.dev` |
| keychain entry   | `com.tanvoid0.portal-desktop`                 | `com.tanvoid0.portal-desktop.dev`                |
| daemon port      | 18420 (the board)                             | 18421 (+N-1 for `dev-instance.mjs N`)            |
| agent-platform   | `%APPDATA%\com.tanvoid0.agentplatform`, 18410 | `…agentplatform.dev`, 18411                      |

The agent-platform service is **one per channel, shared by every instance of it** — it holds a
database, workspaces and a model cache, so a second dev instance attaches to the dev daemon rather
than starting a second writer on the dev database. Its port is a preference: held by a foreign
server, the next free one above it is taken and written to `portal-daemon.json` in the channel's
data dir, which is the lookup every client uses (`platform_daemon::effective_base`). A base URL the
user typed in Settings → AI is honoured verbatim and never moved. Nothing is killed to free a port.

A dev build's first launch **copies** the release's DB, config and master key into its own — real data to work against; its migrations then run on the copy only. Reset dev data by deleting the two `.dev`/`-dev` dirs. The release only ever runs migrations it shipped with.

## When unsure about Svelte 5 or shadcn-svelte

Prefer fetching the real docs over guessing (training data skews Svelte 4 / React):

- Svelte 5 + SvelteKit, compressed for LLMs: https://svelte.dev/llms-small.txt (full: https://svelte.dev/llms-full.txt)
- shadcn-svelte components: https://shadcn-svelte.com/docs
