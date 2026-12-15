# ADR-0001: Run Portal's UI in a browser without faking Tauri

- **Status:** Accepted — core steps 1 to 7 and L1 built (2026-12-11 to 12). L2 (the secret
  required in the installed app) is green-lit and not started.
- **Date:** 2026-12-11
- **Deciders:** Project owner
- **Revisits:** "Decided against: routing the webview over HTTP" in
  [REMOTE_ARCHITECTURE.md](../development/REMOTE_ARCHITECTURE.md), phase 3, which said to look again
  if running the UI in a real browser became a requirement. It has. This ADR keeps that decision for
  the desktop window and settles what the browser does.

## Summary

One piece of work with three parts that depend on each other:

1. **Transport.** The UI gets its own small backend client with two implementations: Tauri IPC in
   the desktop window, HTTP and WebSocket in a browser. The shim goes. The desktop window stays on IPC.
2. **Access.** A secret decides who may use a backend, never a port number. Each instance writes its
   port and secret to a file, so any number can run and a taken port is not a failure.
3. **Contract.** A call promises the same thing on both transports: every failure has a code, the UI
   knows which commands exist before it draws a button, a call is sent twice only when the first
   provably never arrived, and a gap in events ends in fresh data.

Transport without access leaves the dev port open to any local web page. Transport without the
contract only moves today's errors to a new file.

The [plan](#plan) has a core (steps 1 to 6) that stops today's errors, and two later steps that are
not required: running the backend without a window, and requiring the secret in the installed app.

## Context

The same UI runs in four places:

| Where                                   | Reaches the backend through                             |
| --------------------------------------- | ------------------------------------------------------- |
| Desktop window                          | Tauri IPC                                               |
| Android app                             | Tauri IPC to its own Rust shell, which forwards to HTTP |
| Browser on a paired device (shipped)    | HTTP, with a pairing token                              |
| Browser on the dev server (development) | HTTP, through Vite's proxy                              |

The backend is ready for this: about 609 commands answer on both IPC and `POST /rpc/{command}`, and
events go to both. The rest is not. Read from the code on 2026-12-11; counts are from search, not
from a build.

### Transport: the browser fakes Tauri

- **The UI calls Tauri directly.** 93 files import `@tauri-apps/*`, which only works inside Tauri.
- **So the browser fakes it.** `browserShim.ts` installs its own `window.__TAURI_INTERNALS__`. Tauri
  doesn't document that object, so an update can change it. The shim ships in production.
- **The backend needs the desktop app.** The daemon runs inside the Tauri process. With only Vite
  running there is no data, which caused `"get_settings_command" needs the desktop app`.
- **Half the calls skip the client.** About 293 direct `invoke(` lines in 61 files, against 335
  through `invokeClient` in 55. The direct ones get no error wrapping and no log line.
- **Four ways to ask "where am I":** `isTauriEnvironment` (55 lines), `isMobileShell` (41),
  `isBrowserClient` (6 files), `isLocalhost` (4). They answer different questions and are mixed.

### Access: fixed ports and trusting this PC

The backend can run terminals and read the vault, so who may call it matters.

- **The dev port is too trusting.** A debug build treats a page on _any_ localhost port as this PC.
  A dev build starts from a copy of the real database and key.
- **A taken port fails silently.** `serve_on` in [daemon/mod.rs](../../src-tauri/src/daemon/mod.rs)
  logs one line and Portal carries on without its port. The pairing QR code still shows it.
- **`pnpm dev` force-closes other programs.** `killPort` in
  [dev-instance.mjs](../../scripts/dev-instance.mjs) ends whatever is using port 1420.
- **Any program can pass for Portal.** [ensure-portal.mjs](../../scripts/ensure-portal.mjs) accepts
  any successful `/health` reply on 18420.
- **The numbers are copied around:** 18420, 18421 and 1420 are in the app, the scripts and the
  Portal MCP.
- **Packaged test copies would clash.** `PORTAL_INSTANCE` gives a copy its own data, keychain entry
  and lock, but it still asks for port 18420.
- **The pairing token travels in a URL** for `/events` and `/control`, because a browser can't set a
  header on a WebSocket.

### Contract: a call behaves differently per transport

- **Failures can't be told apart.** `/rpc` answers `{"error": "text"}`. A wrong argument, a failed
  command and a bug are all 500. The 401 is plain text. The shim rejects with a bare string.
- **The UI can't know what is missing.** 48 commands are desktop-only (`#[rpc(local_only)]`: vault,
  env files, project move, release, sync-all, some AI). Over HTTP they answer 404, like a typo.
- **Plugin calls always fail in a browser.** Folder picker (12 files), notifications, updater,
  restart, opener, window focus. The shim refuses every `plugin:*` call except events.
- **Made-up results.** With no backend on localhost, `invokeClient` returns `[]`, `0`, `''` or
  `null` by matching the command's name. A page shows "nothing here" instead of an error.
- **Events are lost quietly.** The socket has no replay. A slow reader gets `events://lagged`, which
  nothing in the UI handles. After a reconnect only thread events catch up (they carry a `seq`).
- **Size limits surprise.** A body over 2 MiB gets 413, which the page reports as "cannot reach
  localhost:1420: Failed to fetch". One command has a larger limit, set by hand.
- **Timeouts differ.** HTTP calls through `invokeClient` stop after 30 s. IPC calls never do.
- **The two command lists may differ.** About 606 names in `generate_handler!` against 609 `#[rpc]`
  attributes. A command on one list only works on one transport only.

What already holds and stays: arguments are accepted in snake_case or camelCase; `Window` parameters
don't compile outside a desktop-only command; nothing in the UI uses Tauri `Channel`,
`convertFileSrc` or `emit`, so there is no streaming or file protocol to replace.

### What the solution must do

1. Work in all four places, with nothing faked.
2. Not loosen the installed app's port, which refuses web pages because it can run terminals.
3. Show one clear state when the backend is down, and never a made-up result.
4. Let any number of instances run, whatever ports they get.
5. Land in small steps that each leave the app working.

## How other apps do it

Read from source on 2026-12-11; links are pinned to the commit read.

| App             | Desktop window               | Browser                        | How it chooses                        | What protects the port                                      |
| --------------- | ---------------------------- | ------------------------------ | ------------------------------------- | ----------------------------------------------------------- |
| **Spacedrive**  | Tauri IPC, then its daemon   | `POST /rpc` + `/events` stream | A `Transport` passed in at startup    | Secret file, new each start (daemon); password (web server) |
| **GitButler**   | Tauri IPC                    | `POST /{command}` + `/ws`      | `createBackend()`, set at build time  | This machine only, and only `localhost` pages (any port)    |
| **vibe-kanban** | HTTP: a window on its server | The same HTTP                  | Nothing to choose                     | Host and same-origin checks; port written to a file         |
| **opcode**      | Tauri IPC                    | REST + WebSocket               | Guesses at runtime, fakes `__TAURI__` | Nothing: any website, any network interface                 |

Sources: Spacedrive [transport][sd-t], [daemon secret][sd-a]; GitButler [backend][gb-b],
[port rules][gb-s]; vibe-kanban [window][vk-m], [origin check][vk-o], [port file][vk-p]; opcode
[server][op-w], [fake][op-a]. [Jupyter][jp] also tries other ports and records each server in a file.

What this shows:

- **Nobody we read fakes `__TAURI_INTERNALS__`.** The one app that fakes a Tauri object, opcode, is
  also the least safe. Tauri's own fake is documented as a [test helper][tauri-mocks].
- **An interface with two transports is the usual answer** when commands already exist on IPC.
  Spacedrive's `/rpc` plus `/events` is nearly our daemon's API.
- **HTTP everywhere works too**, but vibe-kanban was a browser app before it [gained a window][vk-i].
- **Trusting localhost is how these ports get attacked.** Web pages could drive
  [opencode][cve-oc] (run commands), [Vitest][cve-vt] (run code) and [Vite][cve-vi] (read
  responses). Our installed app is already stricter than GitButler. Our dev build is not.

## Options

**Transport:**

|                             | A. Keep the shim | **B. Own client, two transports** | C. HTTP everywhere         | D. Plugin      | E. Drop the browser |
| --------------------------- | ---------------- | --------------------------------- | -------------------------- | -------------- | ------------------- |
| Nothing faked               | No               | Yes                               | Yes                        | Depends        | Yes                 |
| Installed port stays closed | Yes              | Yes                               | **No**                     | **No**         | Yes                 |
| Transports to maintain      | 2, one disguised | 2                                 | 1                          | 2              | 1, plus the phone's |
| Work                        | None             | Medium, mostly import swaps       | Medium, plus security work | Small          | Small               |
| Follows                     | opcode           | Spacedrive, GitButler             | vibe-kanban                | Nobody we read | Nobody we read      |

- **A** still rests on an undocumented object, and the "where am I" checks keep spreading.
- **C** is the simplest end state, but the installed port would have to accept a web page, the 48
  desktop-only commands would need a new way in, and every call gets slower, for nothing the desktop
  window lacks.
- **D:** `tauri-invoke-http` limits callers by origin only. `tauri-remote-ui` is reported to ship
  with no authentication (not re-checked). Neither suits a port that can run terminals.
- **E** removes paired-device access, which is already shipped.

**Access:**

|                                 | Fixed ports, trust localhost (today) | **Secret and file** | Named pipes, no port | One backend for all |
| ------------------------------- | ------------------------------------ | ------------------- | -------------------- | ------------------- |
| Same rule for every instance    | No                                   | Yes                 | Yes                  | Yes                 |
| Survives a taken port           | No                                   | Yes                 | Yes                  | No                  |
| Keeps out other localhost pages | Installed app only                   | Yes                 | Yes                  | Depends             |
| Works for phones and browsers   | Yes                                  | Yes                 | **No**               | Yes                 |
| Keeps test data apart           | Yes                                  | Yes                 | Yes                  | **No**              |

Named pipes are the strongest on this PC, but phones and paired browsers need a port anyway, so
there would be two ways in to protect. One backend for all defeats the point of test copies.

**Contract:**

|                                 | Fix errors where they show up | **One contract, generated list** | Typed RPC framework (rspc, tauri-specta) |
| ------------------------------- | ----------------------------- | -------------------------------- | ---------------------------------------- |
| Browser and desktop fail alike  | No                            | Yes                              | Yes                                      |
| Missing command caught at build | No                            | Yes                              | Yes                                      |
| Portal MCP keeps working        | Yes                           | Yes (`error` text kept)          | No, new wire format                      |
| Work                            | Endless                       | Medium                           | Large: 609 commands re-declared          |

A framework also gives typed arguments and results. It can come later on top of the generated list;
it isn't needed to stop the errors.

## Decision

### Part 1: Transport

1. **One client.** The UI imports only `$lib/backend`, which offers `invoke` and `listen` with the
   signatures it uses today. It picks IPC or HTTP once, at startup, with Tauri's public
   [`isTauri()`][tauri-is]. Build-time choice (GitButler) doesn't fit: one Vite server feeds the
   desktop window and the browser at once. Lint refuses `@tauri-apps/*` anywhere else.
2. **All calls go through it.** The 293 direct `invoke(` lines move over. `invokeClient` becomes a
   thin layer on top (its interceptors and log line), or goes if nothing needs them once the client
   logs failures itself. Decide in that step, after reading its callers.
3. **The backend can run without a window (later, step L1).** `pnpm dev:web` starts it
   alongside Vite. It is the same
   program with a flag, because only two Rust files touch the window. A separate program, as
   GitButler has, would mean detaching 609 commands from Tauri.
4. **Reading saved secrets is desktop-only.** `decrypt_credential` joins the vault unlock commands,
   which already are.
5. **The desktop window stays on IPC.**

### Part 2: Access

**A port says where an instance is. It never says who may use it.**

1. **An instance is its identifier,** the name `app_identifier()` in
   [app_paths.rs](../../src-tauri/portal-core/src/app_paths.rs) already gives it. Ports are only a
   preference:

   | Instance               | Identifier                                   | Backend port it tries | Dev server port it tries |
   | ---------------------- | -------------------------------------------- | --------------------- | ------------------------ |
   | Installed app          | `com.tanvoid0.portal-desktop`                | 18420                 | None                     |
   | Dev                    | `com.tanvoid0.portal-desktop.dev`            | 18421                 | 1420                     |
   | Dev 2, 3 and so on (N) | `com.tanvoid0.portal-desktop.dev.instance-N` | 18420 + N             | 1419 + N                 |
   | Packaged test copy     | `com.tanvoid0.portal-desktop.instance-NAME`  | Any free port         | None                     |

2. **Each running backend writes `daemon.json`** in `%APPDATA%\<identifier>\`:

   ```json
   {
     "instance": "com.tanvoid0.portal-desktop.dev",
     "port": 18421,
     "pid": 41235,
     "secret": "64 random hex characters",
     "version": "0.26.1"
   }
   ```

   At start it makes a new secret, tries its usual port, and if that is taken asks the system for
   any free one (which also avoids the ranges Windows reserves for Hyper-V and WSL). It writes the
   file once it has a port, to a temporary name first, and deletes it on exit. The secret is never
   logged, put in a URL or given to a page. On macOS and Linux only the user can read the file. On
   Windows the folder is already private to them.

3. **Programs find an instance by its file.** The Portal MCP, `pnpm portal:ensure` and scripts read
   the file, check that the process is running and that `/health` gives the same instance name
   (this catches a file left by a crash whose port now belongs to something else), then send the
   secret in an `X-Portal-Secret` header.

4. **Who gets in:**

   | Caller                          | Allowed if                                                                      |
   | ------------------------------- | ------------------------------------------------------------------------------- |
   | A program on this PC            | It sends this instance's secret                                                 |
   | Portal's page on the dev server | The dev server sees it came from its own page, and adds the secret              |
   | A paired phone or browser       | It sends its pairing token, as now                                              |
   | Anything else                   | Only `/health` and the pairing request, as now. Being on localhost doesn't help |

   The dev server recognises its own page by `Sec-Fetch-Site: same-origin`, or for a WebSocket by an
   `Origin` that matches `Host`. Browsers set these and pages can't change them. The existing `Host`
   check, which stops DNS rebinding, stays. The dev build's rule for localhost pages goes.

5. **Dev launcher.** `pnpm tauri:dev` and `pnpm dev:web` both start through `dev-instance.mjs`,
   which picks the two ports and the secret once and passes them down as `PORTAL_DEV_PORT`,
   `PORTAL_DAEMON_PORT` and `PORTAL_DAEMON_SECRET`. A Rust rebuild therefore keeps them, and Vite
   always knows where the backend is. Given a port this way, the backend doesn't move to another: it
   stops with a clear error. Only debug builds accept the secret this way. The launcher never closes
   a program it didn't start.

6. **When a port is taken:**

   | What                | What happens                                                               | What you do                                                 |
   | ------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------- |
   | Dev or test backend | Uses a free port                                                           | Nothing                                                     |
   | Dev server          | The launcher picks a free port and tells Tauri                             | Use the address it prints                                   |
   | Installed app       | Uses a free port and shows a notice with the number. Firewall rule follows | Phones: search again. Paired browsers: open the new address |

7. **The token leaves the URL (step L2, built).** For `/events` and `/control`, a browser
   sends the pairing token as
   the first WebSocket frame (`{"t":"auth","token":"…"}`) instead of `?token=`. The backend reads
   no token from a URL: the frame, or the `Authorization` header, which the Android shell has sent
   from its first build. A handshake with no
   credential upgrades as `Anon` — no capability, so no event — and is closed with
   `unauthenticated` unless the frame names a live token within ten seconds.

### Part 3: Contract

1. **Every failure has a code.** `/rpc` keeps `error` as text, so the Portal MCP and scripts keep
   working, and adds `code`:

   ```json
   { "error": "create_task: bad argument `title`: missing field", "code": "bad_arguments" }
   ```

   | Code                | HTTP | Meaning                                        | What the client does                             |
   | ------------------- | ---- | ---------------------------------------------- | ------------------------------------------------ |
   | `unknown_command`   | 404  | No such command in this build                  | Throws. It is a bug                              |
   | `desktop_only`      | 404  | Exists, but only in the desktop window         | Throws. Point 2 should have hidden the button    |
   | `bad_arguments`     | 400  | An argument is missing or the wrong type       | Throws. It is a bug                              |
   | `unauthenticated`   | 401  | No secret or token, or a wrong one (JSON body) | Paired browser: back to pairing. Dev: one banner |
   | `capability_denied` | 403  | The device isn't allowed this (as today)       | Throws, naming the capability                    |
   | `payload_too_large` | 413  | Body over the command's limit                  | Throws with the limit in the message             |
   | `vault_locked`      | 500  | The vault is locked (text stays as it is)      | The unlock button, as today                      |
   | `starting`          | 503  | The backend is up but not ready                | Waits, then sends again                          |
   | `command_failed`    | 500  | The command returned an error                  | Throws the text                                  |

   The client adds two of its own: `unreachable` (no answer at all) and `backend_down` (the dev
   server said the backend isn't running). Both transports throw the same
   `BackendError { code, message, command }`. IPC errors, which are strings today, get
   `command_failed` unless the text is the vault one. Callers that match on text keep working.

2. **The UI knows what exists before it asks.** `pnpm gen:types` also writes the command list from
   the registry `/rpc` uses: each name, whether it is desktop-only, and the capability it needs.
   - `invoke` takes only a name from that list, so a typo or a removed command fails `pnpm check`.
   - `backend.can('command_name')` is false when the command is desktop-only and this is a browser,
     or when the paired device lacks the capability (from `/whoami`, as now). Components hide or
     disable on it.
   - A Rust test asserts that `generate_handler!` and the registry hold the same names.

   A list fetched at runtime isn't needed: the page and the backend always come from the same build.

3. **Desktop features each say what a browser gets.** One module, `$lib/host`, one function per
   feature, and no `plugin:*` call anywhere else:

   | Feature                     | Desktop window         | Browser                                                            |
   | --------------------------- | ---------------------- | ------------------------------------------------------------------ |
   | Pick a folder or file       | Native dialog          | A path field. The path is on the PC either way                     |
   | Save-as (CSV export)        | Native dialog          | Hidden; the command is desktop-only                                |
   | Notifications               | Plugin                 | An in-app toast. Browser notifications later, if wanted            |
   | Open a link                 | Opener plugin          | `window.open`                                                      |
   | Open a folder on the PC     | Opener plugin          | The existing backend command, where there is one. Otherwise hidden |
   | Update, restart             | Updater and process    | Hidden                                                             |
   | Window focus and attention  | Window API             | Nothing                                                            |
   | App identifier, home folder | Tauri `app` and `path` | From `/whoami`                                                     |
   | Deep link, barcode scanner  | Android shell only     | Hidden, as today                                                   |

   "Where am I" becomes two questions only: `backend.kind` (`ipc` or `http`) and
   `host.has('feature')`. The four helpers go, except `isMobileShell`, which is a build flag for the
   Android app and stays inside `$lib/host`.

4. **A call is sent again only if it never arrived.**
   - **Proven not delivered** (`backend_down`, `starting`): the client holds the call and sends it
     when the backend is back, for up to two minutes. This is today's uncommitted fix, kept.
   - **Anything else** (`unreachable`, a connection cut mid-call): the client throws. It can't know
     whether a create or delete ran. TanStack Query already retries reads and never mutations, so
     the client adds nothing.
   - **No idempotency keys.** They would touch every mutating command for a case the rule above
     already avoids.
   - **No made-up results.** `getEmptyValue` and the `strategy` option go. With no backend there is
     one waiting screen (`dev-app-gate.svelte`), and "Look around without data" becomes an explicit
     preview transport that throws `backend_down` for every call.
   - **No default timeout** on either transport. Long work already reports through events. A caller
     that wants a limit passes one. When the event socket drops, calls still in flight fail as
     `unreachable` after a short grace, so nothing hangs on a dead connection.

5. **A gap in events ends in fresh data.** The socket stays without replay. The client emits one
   `backend://resynced` when the socket reconnects or an `events://lagged` frame arrives, and one
   listener in the root layout invalidates all queries. Streams with their own `seq` (threads) catch
   up as now. A new long-running stream must carry a `seq` with a "since" command or be safe to
   refetch whole; that goes in `data-loading-conventions.md`.

6. **Size limits are declared, not discovered.** A command that takes large input says so:
   `#[rpc(max_body = "27MiB")]`. The route reads the limit from the registry, which removes the
   hand-written exception for `coder_save_attachment`. The default stays 2 MiB. Large output stays
   base64 in JSON until something needs more; nothing does today.

## Consequences

**Easier:** Tauri updates can't break the browser. New code can't be browser-broken by accident: a
new command is browser-ready or marked desktop-only where it is written. Browser work needs no
desktop window. Any number of instances can run, and another program on a port is no longer a
failure. A failure in the log says what kind it is. Moving to HTTP everywhere later means changing
one file in the UI.

**Harder:** There are two transports to keep equal, so one suite must run against both. A new native
feature needs a row in the host table. `pnpm gen:types` must run after adding or renaming a command.
A quick `curl` to the backend has to read the secret first, and every client needs the file lookup.
A port in a bookmark may stop working. Saved secrets can't be viewed in a browser. Bad arguments
move from 500 to 400, which a script matching on the status would notice.

**Unchanged:** phone pairing, the Android app, and the installed app refusing web pages.

**Not stopped:** A malicious program running as you can read `daemon.json`. The secret keeps out web
pages, other Windows accounts and programs that connect by accident.

**MCP impact:** `portal.js` must find the installed app by its file and send the secret, but
only in step L2. The core needs no MCP change.
The error text it reads stays; `code` is extra.

**Revisit HTTP everywhere if** bugs keep appearing on one transport only, or Portal must run on a
machine with no desktop.

## Plan

Each step ships alone and leaves the app working.

### Core

Steps 1 to 6 are what stops the errors seen today. Start here.

| #   | Step                                                                                                                                                                     | Size   | Done when                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | --------------------------------------------------------------------------------------------------------- |
| 1   | **Stop today's harm.** The launcher never closes other programs; a notice when the port is taken; `portal:ensure` checks it reached Portal                               | Small  | Tests 1 and 2                                                                                             |
| 2   | **Backend contract.** Error codes, JSON 401, 400 for bad arguments; `max_body` on `#[rpc]`; the handler-against-registry test; `decrypt_credential` desktop-only         | Medium | Test 7 over HTTP; the attachment route has no special case; the MCP still works against the installed app |
| 3   | **Ports and secrets in dev and test.** Write `daemon.json`; fall back to a free port; launcher passes ports and secret; require the secret; drop the localhost-page rule | Medium | Tests 3 to 6 in dev                                                                                       |
| 4   | **`$lib/backend` over IPC.** Swap the imports in 93 files and the direct `invoke(` calls; lint rule; command list from `gen:types`; typed `invoke`; `backend.can`        | Medium | Lint passes, a misspelt command fails `pnpm check`, nothing behaves differently. The shim is still there  |
| 5   | **HTTP transport replaces the shim.** `BackendError` on both transports; the resend rule; drop `getEmptyValue`; `backend://resynced`                                     | Medium | `browserShim.ts` is gone; tests 7 to 9 pass on both transports with the same codes                        |
| 6   | **`$lib/host`.** The feature table; `can` checks on the desktop-only commands' buttons; remove the old "where am I" helpers                                              | Medium | Test 10                                                                                                   |
| 7   | **Correct the docs:** `REMOTE_ARCHITECTURE.md`, `INVOKE_ARCHITECTURE.md`, `CLAUDE.md`, `data-loading-conventions.md`                                                     | Small  | They describe what is built                                                                               |

The uncommitted wait-and-reconnect fix is worth keeping meanwhile. Its reconnect code moves into
step 5 and its waiting screen stays. Until step L1, the browser needs `pnpm tauri:dev` running, and
shows that waiting screen when it is not.

### Later, not required

Worth doing, but nothing in the core waits for them. Each gets its own go-ahead.

| #   | Step                                                                                                                                                                                                                                              | Size  | Done when                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------- |
| L1  | **Backend without a window;** `pnpm dev:web` — **built** (2026-12-12)                                                                                                                                                                             | Small | The browser shows data with no Portal window open; vault reads fail at once as locked                         |
| L2  | **Secret in the installed app.** _Clients, logging and the first-frame token are built; the refusal is not._ The MCP and scripts use the file; the app logs callers without a secret, then refuses them once there are none; token as first frame | Small | A week of normal use logs no caller without it; tests 4 to 6 pass there; no `token=` in any URL the UI builds |

- **L1** is the riskiest step (Tauri has no official windowless mode) and the waiting screen
  already covers a dev app that is not running.
- **L2** is defence in depth: the installed app already refuses web pages. It touches the Portal
  MCP and every script, and the WebSocket token change needs an Android release to finish.

### Tests

1. Another program holds 1420. `pnpm dev` starts elsewhere, and that program is still running.
2. Another program holds 18420. The installed app says so on screen, and `portal:ensure` doesn't
   mistake that program for Portal.
3. Dev 1, dev 2 and another program on 18421 all run at once. Each page shows only its own data.
4. A call with no secret, or another instance's secret, is refused.
5. A page on another localhost port is refused by the backend and by the dev server.
6. The backend is killed and another program takes its port. Clients don't send it the secret.
7. Each error code is produced by a real request and reaches the caller as that code, on both
   transports where it applies. A 3 MiB body to an ordinary command gives `payload_too_large`.
8. Kill the backend mid-session: a call made while it is down completes after it returns; a call cut
   mid-flight throws `unreachable` and is not sent again.
9. Fill the event channel past 256: the page refetches and shows current data.
10. Open every route in a browser with the backend up: the log has no failed call, and no button
    fails for lack of the desktop app.

## Risks and open questions

- **Running Tauri without a window isn't an official mode**, only a pattern users report. Tried on
  Windows first, as this said to: emptying `app.windows` in the config before `Builder::build` works
  — the process serves `/rpc` and `/events` and no window appears. Tauri asks to exit as soon as it
  has no window, so the run loop refuses that one exit request. The hidden-window fallback was not
  needed.
- **Vault with no desktop window:** settled in L1. Every vault command is `local_only`, so the only
  client that could ever answer `vault://unlock-requested` is this app's own webview — the daemon's
  event subscribers do not come into it. `TauriVaultPrompter` therefore asks whether a webview window
  is visible, and with none returns `false` at once, which `require_key` turns into the same
  `CredentialError::VaultLocked` ("Vault is locked") the 120 s timeout used to produce. Measured
  headless: 121 ms, `vault_locked`.
- **Step 3 may break other dev setups**, such as the phone build. Check them.
- **Step L2 would cut off clients that don't send the secret yet.** Which is why its two halves
  shipped apart: the Portal MCP and the scripts now read `daemon.json` and send the secret, and the
  app logs every caller that still arrives without one (once per run per caller, as
  `no-secret caller, still allowed (ADR-0001 L2)`) while continuing to serve it. The refusal is one
  argument — `guard`'s `native_pass` — and is flipped once a week of normal use has logged no such
  caller. Note that a release older than `daemon.json` writes no file, so the first installed build
  that carries it is also the first that can be called with a secret. Until then any program on this PC
  can use the installed port without one, as today. Hence log first, refuse later.
- **606 against 609:** find the three names before step 2; they may be test-only or `cfg`-gated.
- **Agent-platform service: answered — one per channel, not one per instance.** The service is a
  shared AI platform holding a database, workspaces and gigabytes of model cache, so instances of a
  build are meant to share it: a second dev instance attaches to the dev daemon instead of starting
  a second writer on the dev database. What was wrong is that the two _channels_ shared it. Its data
  dir has always split dev from release (`platform_daemon::data_dir`), but the port was the one
  constant `18410` for both and `decide()` attaches to whatever answers `/health` — so whichever
  build spawned first decided which database everyone used, and a debug build could end up on the
  release AI data the `.dev` dir exists to protect. The port now follows the data dir (release
  18410, dev 18411), which is also what makes the port a preference rather than an identity: held by
  a foreign server, the next free one above it is used and written to `portal-daemon.json` in the
  channel's data dir, which is the one lookup every client shares (`effective_base`). A port the
  user typed in Settings → AI is still honoured verbatim and never moved. Nothing is ever killed to
  free a port — and the NSIS hook, which stopped every `agent-platformd.exe` by name, now stops only
  the one at the install path, so installing a release leaves a dev build's service alone.
- **Installing a test copy beside the real app:** the installer is expected to replace the installed
  Portal, because both have the same product name. Check before shipping one.
- **Path field instead of a folder picker:** is typing a path enough, or is a small folder browser
  over an existing listing command wanted? Decide in step 6, per screen.
- **`vault_locked` as 500:** kept so the text match keeps working. Move it to 423 once nothing
  matches on the text.
- **opencode moved its desktop app from Tauri to Electron.** We couldn't find out why.

[sd-t]: https://github.com/spacedriveapp/spacedrive/blob/8d732054e89a/packages/ts-client/src/transport.ts
[sd-a]: https://github.com/spacedriveapp/spacedrive/blob/8d732054e89a/core/src/infra/daemon/auth.rs
[gb-b]: https://github.com/gitbutlerapp/gitbutler/blob/33e45ba4dbfe/apps/desktop/src/lib/backend/index.ts
[gb-s]: https://github.com/gitbutlerapp/gitbutler/blob/33e45ba4dbfe/crates/but-server/SECURITY.md
[vk-m]: https://github.com/BloopAI/vibe-kanban/blob/09576b3e6589/crates/tauri-app/src/main.rs
[vk-o]: https://github.com/BloopAI/vibe-kanban/blob/09576b3e6589/crates/server/src/middleware/origin.rs
[vk-p]: https://github.com/BloopAI/vibe-kanban/blob/09576b3e6589/crates/utils/src/port_file.rs
[vk-i]: https://github.com/BloopAI/vibe-kanban/issues/2429
[op-w]: https://github.com/winfunc/opcode/blob/c24004d3bbc9/src-tauri/src/web_server.rs
[op-a]: https://github.com/winfunc/opcode/blob/c24004d3bbc9/src/lib/apiAdapter.ts
[jp]: https://github.com/jupyter-server/jupyter_server/blob/cb852587633d/jupyter_server/serverapp.py
[tauri-mocks]: https://github.com/tauri-apps/tauri/blob/96a0dd931573/packages/api/src/mocks.ts
[tauri-is]: https://v2.tauri.app/reference/javascript/api/namespacecore/
[cve-oc]: https://github.com/advisories/GHSA-vxw4-wv6m-9hhh
[cve-vt]: https://github.com/advisories/GHSA-9crc-q9x8-hgqq
[cve-vi]: https://github.com/advisories/GHSA-vg6x-rcgg-rjx6
