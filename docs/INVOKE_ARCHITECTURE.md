# Invoke Architecture

The UI reaches the backend through one client, `$lib/backend`, and reaches the
desktop's own features through one module, `$lib/host`. Nothing else may import
`@tauri-apps/*`: `portal/no-tauri-imports` fails the lint everywhere but
[`src/lib/backend/ipc.ts`](../src/lib/backend/ipc.ts) and
[`src/lib/host/tauri.ts`](../src/lib/host/tauri.ts).

This is what [ADR-0001](architecture/adr-0001-browser-support.md) built. Read it
for why; this page is what you work with.

## The client: `$lib/backend`

```typescript
import { invoke, listen } from '$lib/backend';

const projects = await invoke<Project[]>('get_all_projects');
const unlisten = await listen<Task>('tasks://changed', (e) => apply(e.payload));
```

- **`invoke(command, args?)`** takes a command name from
  [`src/lib/backend/generated/commands.ts`](../src/lib/backend/generated/commands.ts),
  written from the same `inventory` registry that `POST /rpc/{command}`
  dispatches on. A typo, or a command deleted in Rust, fails `pnpm check` — not
  a call at runtime. Regenerate it with `pnpm gen:types` after adding or
  renaming a command.
- **Arguments** are accepted in camelCase or snake_case: Tauri maps `{ sdkType }`
  to `sdk_type`, and the HTTP transport passes the body through as it is.
- **`listen(event, handler)`** has Tauri's signature on either transport.
- **`backend.kind`** is `'ipc'` or `'http'`, decided once on first use with
  Tauri's own `isTauri()`: the desktop window and the Android shell have a
  runtime behind them, a browser does not. There is no third answer, and no
  "am I in Tauri" helper left to ask — `isTauriEnvironment()` and `isLocalhost()`
  are gone.
- **`backend.can(command)`** is false when the command is `#[rpc(local_only)]`
  and this is not the desktop window, and false when a paired device's
  capabilities do not cover it. Hide the control on it; see "Desktop-only
  commands" below.

### The two transports

| Where                         | Transport                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------- |
| Desktop window                | Tauri IPC (`ipc.ts`)                                                         |
| Android app                   | Tauri IPC to its own Rust shell, which forwards to HTTP                      |
| Browser on the dev server     | HTTP + WebSocket (`http.ts`) to its own origin; Vite's proxy adds the secret |
| Browser paired with a desktop | HTTP + WebSocket with a pairing token                                        |

Nothing fakes Tauri any more. The old `browserShim.ts`, which installed a
counterfeit `window.__TAURI_INTERNALS__` so that `@tauri-apps/api` would
unknowingly call a browser, is gone, and so is `invokeClient` with its
interceptors, its `strategy` option and its made-up empty values. A page with no
backend gets one waiting screen
([`dev-app-gate.svelte`](../src/lib/components/layout/dev-app-gate.svelte)), not
a `[]` that looks like real data.

### How a caller proves itself

A port says where an instance is, never who may use it. Each running backend
mints a secret at start and writes it, with its port, pid and identifier, to
`daemon.json` in its own config directory —
[`src-tauri/src/daemon/instance.rs`](../src-tauri/src/daemon/instance.rs) is the
writer, and on Windows that is
`%APPDATA%\com.tanvoid0.portal-desktop\daemon.json` for the installed release
and `...-desktop.dev\` for a debug build.

| Caller                          | What it sends                                                          |
| ------------------------------- | ---------------------------------------------------------------------- |
| A program on this PC            | `X-Portal-Secret`, read from that instance's `daemon.json`             |
| Portal's page on the dev server | Nothing; Vite's proxy adds the secret to its own page's calls          |
| A paired phone or browser       | Its pairing token: `Authorization: Bearer`, or a socket's first frame  |
| Anything else                   | Only `/health` and `/pair/request` — being on localhost grants nothing |

A client reads the file, checks the pid is alive and that `/health` names the
same instance (a crash leaves the file behind, and its port may since have
become someone else's), and then sends the secret.
[`scripts/portal-daemon.mjs`](../scripts/portal-daemon.mjs) is that lookup for
this repo's scripts (`pnpm portal:ensure` and the QA harness use it); the Portal
MCP, which lives outside this repo, carries its own copy in `findPortal`.

**The installed release still accepts a native caller that sends no secret**, and
logs each one once per run (`no-secret caller, still allowed (ADR-0001 L2)` in
the app log). That is deliberate: the Portal MCP and every script reach the
release that way today, and a release older than `daemon.json` has no secret to
offer at all. When a week of normal use logs none, `guard`'s `native_pass`
argument becomes a plain `false` and the pass is gone. A debug build never had
it: everything that talks to a dev backend is ours and sends the secret.

A pairing token rides the **first WebSocket frame** on `/events` and `/control`
— `{"t":"auth","token":"…"}` — because a URL ends up in `Referer`, in a proxy's
log and in any request line someone records. Such a handshake upgrades as
`Anon`, which holds no capability, and is closed with `unauthenticated` unless
the frame names a live token within ten seconds. No token is read from a URL; the
Android shell, which can set headers, sends `Authorization: Bearer` instead.

### The backend with no window (`pnpm dev:web`)

The browser does not need the desktop window at all. `pnpm dev:web` passes
`PORTAL_HEADLESS=1`, which `headless()` in `src-tauri/src/lib.rs` reads to empty
Tauri's window list before the app is built; the database, the daemon and every
service come up unchanged, and the run loop refuses the exit Tauri asks for the
moment it finds it has no window. The UI is then whatever browser is pointed at
the dev server, over the HTTP transport in the table above.

Two things follow from there being no webview:

- The IPC transport is absent, so the `local_only` commands (49 of them) answer
  `desktop_only` to every caller. `backend.can()` already hides their controls.
- A vault-gated command cannot prompt, because every vault command is
  `local_only` and only the webview could have answered
  `vault://unlock-requested`.
  [`prompter.rs`](../src-tauri/src/domains/credentials/prompter.rs) asks whether
  a webview window is visible and, with none, fails the call at once rather than
  waiting out its 120-second timeout: `CredentialError::VaultLocked`, the
  familiar `Vault is locked`. The same holds for a window that was hidden.

### Every failure has a code

A failed call throws a `BackendError { code, message, command }` on both
transports. The codes are the strings `rpc::ErrorCode::as_str` writes in
[`src-tauri/src/rpc.rs`](../src-tauri/src/rpc.rs), plus two the client raises
itself:

| Code                | Meaning                                    | What to do                            |
| ------------------- | ------------------------------------------ | ------------------------------------- |
| `unknown_command`   | No such command in this build              | It is a bug                           |
| `desktop_only`      | Exists, but only in the desktop window     | `can()` should have hidden the button |
| `bad_arguments`     | An argument is missing or the wrong type   | It is a bug                           |
| `unauthenticated`   | No secret or token, or a wrong one         | Paired browser: back to pairing       |
| `capability_denied` | This device is not allowed it              | Name the capability                   |
| `payload_too_large` | Body over the command's `#[rpc(max_body)]` | Say the limit                         |
| `vault_locked`      | The vault is locked                        | The unlock button                     |
| `starting`          | Up but not ready                           | Held and sent again, by the client    |
| `command_failed`    | The command returned an error              | Show the text                         |
| `unreachable`       | No answer at all (client-side)             | Throws; never sent twice              |
| `backend_down`      | The dev server says the app is not running | Held and sent again, by the client    |

`message` is the backend's own sentence, untouched, so the places that match on
text (the vault unlock, the GitHub token errors) keep working. An IPC rejection
— a plain string, for a `Result<_, String>` command — becomes `command_failed`,
or `vault_locked` when it carries that sentence.

**A call is sent again only if it provably never arrived** (`backend_down`,
`starting`): the client holds it for up to two minutes. Anything cut mid-flight
throws, because it cannot know whether a create or delete ran. TanStack Query
already retries reads and never mutations, so callers add nothing.

**A gap in events ends in fresh data.** When the event socket reconnects, or the
backend reports it dropped frames, the client emits one `backend://resynced` and
the root layout invalidates every query. A new long-running stream must carry a
`seq` with a "since" command, or be safe to refetch whole — see
[`.cursor/rules/data-loading-conventions.md`](../.cursor/rules/data-loading-conventions.md).

## The desktop's own features: `$lib/host`

One function per feature, each with a browser answer. Never a `plugin:*` call
anywhere else.

```typescript
import { host } from '$lib/host';

const folder = await host.pickFolder({ title: 'Project folder' });
if (host.has('updater')) await host.checkForUpdate();
```

| Feature                         | Desktop window         | Browser                                         |
| ------------------------------- | ---------------------- | ----------------------------------------------- |
| `pickFolder` / `pickFile`       | Native dialog          | A path field (the path is on the PC either way) |
| `pickSavePath`                  | Native dialog          | Hidden; the command behind it is desktop-only   |
| Notifications                   | Plugin                 | An in-app toast                                 |
| `openLink`                      | Opener plugin          | `window.open`                                   |
| `openPath`                      | Opener plugin          | The backend command, where there is one         |
| `checkForUpdate`, `relaunchApp` | Updater and process    | Hidden                                          |
| `focusWindow`                   | Window API             | Nothing                                         |
| `appIdentifier`, `homeFolder`   | Tauri `app` and `path` | From `/whoami`                                  |
| Deep link, barcode scanner      | Android shell only     | Hidden                                          |

`host.has(feature)` is the gate. A `false` means **hide** the control, not
disable it with a tooltip about what a desktop app would have done.
`isMobileShell` lives here too — it is a build flag for the Android app.

## Layering

1. **Routes and components never call `invoke()` directly.** They call a domain
   service, an `api/*.ts` wrapper, or a Query.
2. **`api/*.ts` and `services/*.ts`** are where commands are called, each with a
   typed method. Rust answers snake_case; map it in `utils/normalize*.ts`.
3. **Data loading** goes through TanStack Query (`src/lib/domains/shared/query/`),
   never a `writable()` store for server state, and never at module import time.

### Desktop-only commands

49 commands are `#[rpc(local_only)]` — the vault reads, `decrypt_credential`,
the restore and update paths. They are registered, so an HTTP caller is told
`desktop_only` rather than `unknown_command`, but no browser can reach them. Put
`backend.can('the_command')` on the control:

```svelte
{#if backend.can('decrypt_credential')}
  <Button onclick={reveal}>Reveal</Button>
{/if}
```

## Streaming

For a command that reports through per-call events rather than a return value,
`liveStream` in [`src/lib/backend/stream.ts`](../src/lib/backend/stream.ts)
listens for its `:stream:` event triple. Let errors propagate; the client
already writes one WARN line to the app log for every failed call, whoever
swallows it.
