# Portal Mobile — the phone (and any other device) as a client of Portal Desktop

**Status:** Phases 0, 1, 2, 3a and the Phase 5 resource monitor are done on `main`. Phase 0 shipped and
verified (`7aeed3da`, `b575e599`, 2026-11-12/13) — real-phone pairing
confirmed end to end. The browser/
other-desktop client ("Other clients", below) is merged to `main` too, and
the live browser check has now been run (2026-11-14, dev daemon :18421,
browser-pane tab): `pnpm build:client` → daemon's fallback_service served
`/connect` correctly, the browser client came up and the page rendered the
real connect UI (not a crash). (That run predates ADR-0001 step 5, when the
client was still `browserShim.ts` installing `__TAURI_INTERNALS__`; what it
proved about the daemon and `/connect` still holds.) `mobile_pair` against
`127.0.0.1:18421` failed outright (`TypeError: Failed to fetch`) — browser
treats `localhost` and `127.0.0.1` as different origins even on the same
port/machine, so the preflight/fetch never reaches the daemon; pairing
against the literal `localhost` host the page was served from worked,
reaching the real "Approve on your PC…" long-poll state. Did not click
Approve — that's a device-approval decision inside the running desktop app,
which needs either the native window (computer-use, gated behind a
one-time permission dialog) or someone at the keyboard; out of reach for an
unattended run. See "State of the tree" for what's built and the open
follow-ups.
Supersedes "Phase 5 — Android client" in
[REMOTE_ARCHITECTURE.md](REMOTE_ARCHITECTURE.md), which planned to extend Portal
Remote's Kotlin app.

## Product

Portal is a tool for software developers: it automates and simplifies day-to-day
development, on the PC and from any secondary device — phone, laptop, another
desktop. The secondary device is the same product at a distance — check a
pipeline, answer an agent's permission prompt, steer a coder thread, triage the
board — not a media remote. Same Wi-Fi today; an intermediate relay for
any-internet access later.

That ordering decides priorities: developer workflows first, PC control
(trackpad, mirror) after.

## Decision

One Android app, built from **this repo**, as a Tauri 2 mobile target that ships
the **same SvelteKit frontend** and talks to the desktop daemon.

| Option                                | UI reuse                 | Cost of each new Portal feature on phone | Verdict   |
| ------------------------------------- | ------------------------ | ---------------------------------------- | --------- |
| Extend Portal Remote (Kotlin/Compose) | none — different toolkit | rebuilt by hand in Compose, forever      | rejected  |
| React Native                          | none — Svelte ≠ React    | rebuilt by hand, plus a third UI stack   | rejected  |
| **Tauri Android, thin client**        | all of `src/`            | add a `cap` to the command; UI is free   | **taken** |

Why the Kotlin app loses despite being 23k lines of working code: it is a PC
remote with its own design language (HUD, cut corners, monospace). Controlling
Portal itself means tasks, projects, coder, agents, terminal, pipelines — about
30 frontend domains that already exist here in Svelte. Rebuilding them in
Compose doubles every future feature. With the thin client the phone UI _is_ the
desktop UI, so it cannot drift.

## Other clients: laptop, a second desktop

The transport (`/rpc` + `/events` over a Bearer token) and the UI (this repo's
`src/`) are already device-agnostic — nothing below is phone-specific. A
laptop or another desktop reaching your main PC needs no Android/Tauri shell
at all: it already has a browser. Point it at the daemon with a thin web
build of `src/` (same `VITE_PORTAL_MOBILE` flag family, same `/connect`
pairing flow) and it's the identical client, just served as a page instead of
an APK. One client implementation (phase 0-3 below), two delivery shapes:
installed app (phone) and browser page (laptop/desktop). Falls out of the
existing plan; not a separate phase to design.

## How it works

```
phone                                         desktop
┌─────────────────────────────┐               ┌──────────────────────────┐
│ webview: same src/ build    │               │ Portal Desktop           │
│   invoke('get_tasks', args) │               │  daemon :18420 (axum)    │
│        │                    │               │                          │
│ mobile/src-tauri (~300 LOC) │  HTTP + WS    │                          │
│   catch-all invoke handler ─┼──────────────▶│ POST /rpc/get_tasks      │
│   events bridge ◀───────────┼───────────────│ WS   /events             │
│   mobile_pair / _connect    │──────────────▶│ POST /pair/request       │
└─────────────────────────────┘  Bearer token └──────────────────────────┘
```

- **No transport layer in the frontend.** `invoke` and `listen` are untouched;
  the mobile Rust shell forwards any command name to `/rpc/{command}` and
  re-emits `/events` frames as Tauri events. The frontend only knows
  `VITE_PORTAL_MOBILE=1` (connect screen, nav filtered by capability, desktop-only
  startup calls skipped).
- **Requests leave from Rust, not the webview**, so they carry no `Origin`
  header. The daemon's "refuse every Origin" rule stays exactly as it is.
- **Security model is the daemon's, unchanged:** per-device token, capabilities
  chosen at approval, credentials/vault never remote, sensitive caps opt-in.
- `mobile/src-tauri` is a separate crate on purpose: it must not link
  `portal-core` (pty, sqlite have no business on a phone), and the desktop
  build cannot be broken by it.

## Phases

Each ships on its own.

0. **Shell + connect** — `mobile/src-tauri`, `GET /whoami`, `/connect` screen
   (discover / QR / manual), nav filtered by caps, startup hardening.
1. **Phone polish of the capped domains** — dashboard, tasks, projects, coder,
   agents, terminal at phone width. Fix per page; no redesign.
   **Done** (`9df9372f`, 2026-11-14): the main nav sidebar, the per-domain
   sidebar (`ShellSidebarLayout` — tasks' project/archive panel, also used
   by sdk/settings/cloud/utilities), and the coder workspace rail all
   defaulted their `open` state to `true`; the shadcn Sidebar/Sheet context
   mirrors that into the mobile Sheet's open state at construction, so each
   auto-opened as a full-page overlay on first mobile visit. Now default
   closed under 768px (via the existing `IsMobile` hook), and skip the
   desktop open/close cookie there. Also fixed: `PageHeader`'s title/actions
   row never wrapped (title text overlapped the buttons at 375px, affecting
   every page that uses it), and the terminal's 70/30 resizable split stayed
   side-by-side instead of stacking, leaving the main pane unusably narrow.
   Agents and dashboard/projects needed no changes beyond the shared fixes
   above. Verified live via `pnpm dev` + browser pane at 375×812.
2. **Widen the remote surface to the dev workflows** — give caps to
   pipelines/actions (run, watch, Diagnose & fix), n8n, github, and
   notifications (`event_cap` currently withholds them). One attribute per
   command, plus a row in the approval UI.
   **Done** (pending commit, 2026-11-14): six new caps — `pipelines`,
   `actions`, `github`, `github.write`, `n8n`, `n8n.run` — attributed across
   `rpc.rs` (the command → cap map and `SENSITIVE_CAPS`),
   `automation/commands.rs`, `github/commands.rs`, `pipelines/commands.rs`,
   and `scripts/commands.rs`. Run/cancel ops reuse the existing
   `terminal.exec` cap rather than a new one; `github.write` and `n8n.run`
   are sensitive and
   opt-in, not default, since both can run arbitrary commands (editing/
   dispatching on GitHub, or an n8n workflow node) the same way
   `terminal.exec` can. `event_cap` in `daemon/mod.rs` is generalized: a
   `<domain>://...` event now auto-maps to any registered cap of the same
   name, with `terminal`/`shell-integration` → `terminal.exec` and
   `pipeline-*` → `pipelines` kept as prefix exceptions since neither fits
   the `domain://` shape. `navCaps.ts` gained the two matching nav entries:
   `/pipeline-runs` → `pipelines`, `/github` → `github`.
3. **Push when it matters** — agent needs a permission decision, pipeline
   failed, run finished: Android notification with the action on it. This is
   the feature that makes the phone worth carrying for development.
4. **Relay (any internet)** — an intermediate server both sides dial out to.
   Prerequisites, in order: end-to-end encryption keyed at pairing (the relay
   must only ever see ciphertext — it would otherwise sit in front of terminal
   exec), then the relay itself. The phone side is a one-file change: the
   connection becomes a URL instead of `host:port`; `/rpc` and `/events` keep
   their shape. Not built until LAN use is solid.
5. **~~PC control in Svelte~~ — cancelled (2026-11-20).** Was: trackpad +
   keyboard page over `/control`. The daemon-side plumbing (`daemon/input.rs`'s
   `enigo` injection, the `remote.input` cap) was built toward this but is now
   removed — we are not using Portal Desktop for full remote/media control of
   the PC, by this app or by Portal Remote. The resource-monitor half of this
   phase shipped: `host_stats` + `disk_usage` sit under the default `sysinfo`
   cap and the `/system` page reads them (#1057, #1060).
6. **~~Media-remote features~~ — cancelled (2026-11-20).** Was: screen mirror,
   files, now-playing/volume, ported from Portal Remote's C# server. Same
   reasoning as phase 5 — out of scope for this app.

## Phase 0 spec (for whoever executes)

**Preconditions**

- **Disk:** `D:` had 0 GB free on 2026-11-12 (3.7 GB after deleting the mobile
  `target/`). An Android build needs roughly 10–15 GB (cargo target per ABI +
  Gradle + NDK sysroot). Free space or point `CARGO_TARGET_DIR` at `C:` first.
- `ANDROID_HOME=D:\sdk\android`, `NDK_HOME=D:\sdk\android\ndk\28.2.13676358`,
  `JAVA_HOME` = `~/.sdkman/candidates/java/21-tem` (default JDK 25 will likely
  break AGP).
- `rustup target add aarch64-linux-android x86_64-linux-android` (not installed).
- AVDs exist (`Pixel_9a`, `portal_claude`, …). No physical device attached.

**Rust shell — `mobile/src-tauri/`** (crate `portal-mobile`, id
`com.tanvoid0.portal.mobile`; must not depend on `src-tauri` or `portal-core`)

- `frontendDist` = root SvelteKit build, built with `VITE_PORTAL_MOBILE=1`.
- Stored connection `{host, port, token, name}` (plus the device's own `device`
  name, once paired): JSON in the app data dir.
- Local commands — the contract the frontend codes against:

| Command                               | Behaviour                                                                                                       |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `mobile_status()`                     | `{connected, host, port, name, caps: string[]}`                                                                 |
| `mobile_pair({host, port, device})`   | `POST /pair/request`, long-poll ≤175 s. 403 denied / 408 timeout / 429 rate-limited → distinct readable errors. |
| `mobile_connect({host, port, token})` | Verify with `GET /whoami`, store, start events bridge. QR payload: `portalremote://{ip}:{port}/{token}`.        |
| `mobile_disconnect()`                 | Stop bridge, delete stored connection.                                                                          |
| `mobile_discover()`                   | UDP broadcast `PORTALREMOTE?` to 8765, collect replies ~1.5 s → `[{host, port, name, version}]`.                |
| `mobile_control_send({frame})`        | Queue one `/control` frame, fire-and-forget. Daemon `{t:"error"}` replies → `mobile://control-error`.           |

- Event `mobile://connection` (payload = status) on every change, including a
  401 from the daemon (token revoked → disconnected).
- **Catch-all:** custom `Builder::invoke_handler` closure. `mobile_*` handled
  locally; every other command → `POST /rpc/{command}`, Bearer token, JSON args
  as sent (`/rpc` accepts camelCase). Non-2xx → reject with the body text.
  `plugin:*` commands are routed by Tauri and never reach the closure. Check the
  `Invoke` / `InvokeResolver` / `InvokeBody` API against the tauri source —
  don't guess it.
- **Events bridge:** tokio-tungstenite to `/events` with the Authorization
  header, `app.emit(event, payload)` per frame, capped-backoff reconnect.
- `tauri-plugin-barcode-scanner` for QR. Android manifest: INTERNET +
  cleartext traffic allowed (daemon has no TLS).

**Daemon — `src-tauri/src/daemon/mod.rs`, additive**

- `GET /whoami` (same guard as `/rpc`) →
  `{name, version, local, device_id, caps}`; local caller → all caps. One test.

**Frontend — `src/**`, everything behind `VITE_PORTAL_MOBILE === '1'`\*\*

- `src/lib/domains/mobile/`: `isMobileShell`, runes connection state over
  `mobile_status` + `mobile://connection`, pure `parsePairUrl` + one vitest.
- `/connect` route: discovered list → pair (waiting-for-approval state), Scan
  QR, manual host/port (default 18420), editable device name.
- Root layout: not connected → `/connect`; dropped/revoked → `/connect` + toast.
- Nav (`src/lib/config/main-nav.ts`) filtered to what the device's caps can
  serve; entries with no capped backend hidden; Disconnect entry + PC name.
  Reuse the existing sidebar's mobile drawer.
- Guard desktop-only startup calls (updater, window APIs, notification/dialog/
  opener plugins, uncapped settings commands) so they don't throw or toast.
- `viewport-fit=cover`, safe-area padding, inputs ≥16px.

**Gates**

- `pnpm check && pnpm lint` (redirect output; piping masks the exit code).
- `cargo check` + `cargo test` in `src-tauri`; `cargo check` in
  `mobile/src-tauri` for host and `aarch64-linux-android`.
- `tauri android build --debug` → APK; install on an AVD. Note `10.0.2.2` is
  loopback to the daemon, so UI can be exercised there but pairing/token/caps
  need a real phone on the LAN (blocked by the network issue under Known
  ceilings until that is resolved).
- Reviewer pass on the catch-all handler and `/whoami` (trust boundary).

**State of the tree (2026-11-13)** — Phase 0 is done, on `main`, debug APK
built and installed on a real phone, pairing handshake confirmed over the LAN.
Full account: [.claude/handoff-portal-mobile-apk.md](../../.claude/handoff-portal-mobile-apk.md).

- `mobile/` — Rust shell (`src/lib.rs`: catch-all invoke handler, `mobile_*`
  commands, events bridge), `tauri.conf.json`, capabilities. `gen/android/` is
  gitignored (generated Gradle project; a machine-specific build-runner path
  fix lives only there, see follow-ups below).
- `src/lib/domains/mobile/*` (`connection.svelte.ts`, `navCaps.ts`,
  `pairUrl.ts`, `shell.ts`), `src/routes/connect/+page.svelte`.
- `src-tauri/src/daemon/mod.rs` — `/whoami`, `/events` frames, `/rpc/{cmd}`,
  `/pair/request`, UDP discovery `:8765`.
- Frontend glue: `+layout.svelte` (connect gate), `app-shell.svelte` (nav
  cap-filter + disconnect), `notify.ts` (guarded), `app.html`/`app.css`
  (viewport-fit, 16px mobile inputs).

**Open follow-ups** (none block using the app; tracked loosely under board
task #542, pick up as wanted):

1. ~~**Real bug:** the pairing notification's "Review" button doesn't navigate
   to `/devices`.~~ **Fixed** in `00e3b771` (2026-11-12): already-on-route
   `goto()` is a no-op, and the persistent toast never dismissed itself, so a
   working click looked dead. `toast.svelte`'s `handleAction` now dismisses
   after running the action, for every caller.
2. **Durable build fix:** `tauri android init` regenerates
   `gen/android/buildSrc/.../BuildTask.kt` with a bare `tauri` arg that fails
   (`MODULE_NOT_FOUND`); it needs hand-patching to the absolute CLI path every
   time. Not started.
3. UDP discovery (`mobile_discover`) not independently confirmed — the test
   phone's busybox `nc` lacks `-b`. Manual host/port pairing works regardless.
4. Phases 1, 2, 3a and the Phase 5 resource monitor are done (see the list above); the rest ship on their
   own. Revoking a device, changing its caps, or an expired grant closes its
   open `/events` and `/control` sockets (`daemon/pairing.rs`: `drop_device`,
   plus an expiry sweep every 60 s).

## Other clients: browser and other-desktop (2026-11-14)

Phase 0's "one Android app" decision extends to any device with a browser on
the LAN — a laptop, another PC, a tablet — with no install at all, by serving
the same thin-client frontend build straight off the daemon instead of a
second native shell.

**Trust change (prerequisite, already landed):** `classify()` in
`src-tauri/src/daemon/mod.rs` used to give any `Origin`-bearing request a flat
403, which also meant the free loopback pass never had to consider browsers.
Narrowed to: loopback only gets the free `Local` pass when there is **no**
`Origin` header (every native command is loopback-no-Origin); an
`Origin`-bearing request — browser-originated, loopback or remote — instead
falls through to the same bearer-token check a remote peer needs. A visited
page can't forge a token it was never handed, so this is what actually keeps
it off the port, not the `Origin` value itself. A browser `WebSocket`
handshake can't set a custom header, so on `/events` and `/control` a browser
sends the token as the socket's first frame (`{"t":"auth","token":"…"}`,
ADR-0001 L2). It only ever resolves to a paired device (`Remote`), never to the
loopback pass, and no token is read from a URL.

**The browser client** (`src/lib/backend/http.ts`) is the web counterpart to
`mobile/src-tauri/src/lib.rs`. Until ADR-0001 step 5 it was
`src/lib/domains/mobile/browserShim.ts`, which installed a counterfeit
`window.__TAURI_INTERNALS__` so that `@tauri-apps/api` would unknowingly call
a browser; it is now simply the HTTP transport `$lib/backend` chooses when
there is no Tauri runtime, and nothing fakes Tauri. Its contract is the Rust
shell's, unchanged — `mobile_status/_pair/_connect/
_disconnect/_discover` run locally against `localStorage` (no filesystem in a
browser); everything else forwards to `POST /rpc/{command}` with a bearer
token. The ascii-alnum/underscore command-name check it used to mirror
(`mobile/src-tauri`'s `forward()`, `commandName.ts`'s `isForwardableCommand`)
is no longer needed on this side, because `invoke` only takes a name from the
generated command list, so a command like `plugin:barcode-scanner|scan` (no
browser equivalent — no QR scanning here, manual/discovered pairing only)
rejects cleanly instead of forwarding garbage; `/events` is bridged with a
plain `WebSocket` and the same capped-backoff reconnect as the Rust client. No
transport code in the rest of the frontend changes — `invoke`/`listen` stay
exactly what the desktop app already calls.

**`/control` from both clients:** `invoke('mobile_control_send', { frame })`
queues one `/control` frame (e.g. `{ t: 'ping', seq: 1 }`) and returns at once.
Each client opens one `/control` socket lazily, reuses it, and opens a fresh
one on the next call after it closes. The Android shell authenticates with
`Authorization: Bearer` (plus `X-Portal-Device` when it knows the device's
name) and keeps the token in Rust — the page only hands over the frame; the
browser has no header to set, so it sends the first frame as it does on `/events`,
and does not retry a handshake that failed for a second. The `hello` and the
event fanout the daemon also sends on `/control` are dropped (already on
`/events`); its `{t:"error"}` replies arrive as the `mobile://control-error`
event, re-emitted as just `{ t: 'error', message }` with the message capped at
200 characters — today that's only the frame type "not implemented yet: …",
since the daemon only otherwise answers `ping`. No frame type is actually
served over `/control` yet: the `remote.input` cap and its `daemon/input.rs`
backend (trackpad/keyboard injection, phase 5 above) were removed
(2026-11-20) — we are not using this transport for PC remote control.

**Serving it:** `pnpm build:client` builds the SvelteKit frontend with
`VITE_PORTAL_MOBILE=1` to its own `build-client/` output dir (NOT `build/` —
the desktop app's `frontendDist` already points there, and Android's mobile
build also lands in the repo-root `build/`; a third build sharing that folder
would silently stomp whichever one built last). The daemon serves it via a
`fallback_service` (`tower-http`'s `ServeDir`) added to the router _after_
`.with_state()`, which — because axum's `Router::layer` only wraps routes
registered before it's called — puts it outside the `guard` middleware
entirely: anyone who can reach the port gets the app shell unauthenticated,
same as any other static site, since it holds no data or secrets; pairing and
every `/rpc` call the shell itself then makes still go through `guard` like
any other page-originated request. Open design call: where the daemon finds
`build-client/` at runtime. Dev resolves it at compile time relative to
`src-tauri`'s own manifest dir (mirrors `frontendDist` being a relative path
in dev). Release resolves it via Tauri's own resource dir, shipped there by
`tauri.conf.json`'s `bundle.resources` + a `beforeBundleCommand: "pnpm
build:client"` hook — so packaging fails loudly if the client build is
missing rather than shipping an app with a silently absent web client.
`build-client/.gitkeep` is tracked (empty) so `cargo check`/`build` succeed
before anyone has run the real build — `tauri-build` validates `bundle.
resources` paths exist on every compile, not only on package.

**Reachability:** unchanged from phase 0 — the LAN listener only binds when
the remote toggle is on, so this is opt-in, not a port that's always open to
the network.

## What happens to Portal Remote

Frozen, not deleted. It stays the tool for what it alone does well today
(mirror, phone-as-speaker, casting, in-app browser) until phase 4 covers the
parts worth keeping. No new features go there.

## Known ceilings

- No TLS: token and traffic are cleartext on the LAN. Same as Portal Remote;
  fix belongs in the daemon (self-signed cert pinned at pairing) before any
  internet relay.
- Token is stored in an app-private file, not the Android Keystore.
- `remote_lan_enabled` needs an app restart to take effect.
- Open network issue from 2026-11-11: the S26 Ultra could not TCP-connect to the
  desktop (Avast SecureLine suspected) — see
  `.claude/handoff-phone-pairing-vpn-firewall.md`. Emulator testing goes through
  `10.0.2.2`, which the daemon sees as loopback (so it bypasses token auth — fine
  for UI work, useless for testing pairing).
