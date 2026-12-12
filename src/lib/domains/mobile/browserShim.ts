/**
 * A browser (or other-desktop) `window.__TAURI_INTERNALS__` so the unmodified
 * mobile frontend (`invoke`/`listen` from `@tauri-apps/api`) runs against the
 * daemon directly, with no Rust shell in between — the web-client counterpart
 * to `mobile/src-tauri/src/lib.rs`. Mirror its behaviour, don't redesign it:
 *
 * - `mobile_status`/`mobile_pair`/`mobile_connect`/`mobile_disconnect` behave
 *   the same as the Rust version, storing `{host, port, token, name}` in
 *   `localStorage` instead of a file (a browser has no filesystem).
 *   `mobile_discover` always returns `[]` — no UDP from a browser; manual
 *   host/port entry on `/connect` already covers it.
 * - `mobile_control_send({frame})` queues one frame on a lazily-opened
 *   `/control` WebSocket (`?token=`, since a handshake can't carry a header)
 *   and returns at once; the daemon's `{t:"error"}` replies come back as
 *   `mobile://control-error`.
 * - Everything else forwards to `POST /rpc/{command}` with a bearer token,
 *   except the two `plugin:event|*` commands `@tauri-apps/api/event`'s
 *   `listen`/`_unlisten` issue, which are served locally against the
 *   `/events` WebSocket bridge below.
 * - Tauri commands reject with a plain string (`Result<_, String>`), not an
 *   `Error` — `$lib/utils/errorMessage.ts` already accounts for this, so the
 *   shim matches it rather than rejecting with `Error` objects.
 */
import { isMobileShell } from './shell';
import { isForwardableCommand } from './commandName';

const STORAGE_KEY = 'portal-client-connection';

/** Frames the `/control` socket may hold while it is still opening — mirrors the Rust shell's `CONTROL_QUEUE`. */
const CONTROL_QUEUE = 64;

/** Longest `{t:"error"}` message (in characters) the page is handed — mirrors `CONTROL_ERROR_MAX` in the Rust shell. */
const CONTROL_ERROR_MAX = 200;

/** How long a failed `/control` open is not retried; see `Bridge.controlSend`. */
const CONTROL_RETRY_MS = 1000;

/** How long a call made while the dev app is down waits for it to come back. Bounded, so a
 * click cannot take effect long after it was made, nor a poll pile up calls without end. */
const HOLD_MS = 120_000;

/** How often to look for a dev app that is down. It is on this PC, so no long backoff. */
const FOLLOW_RETRY_MS = 2000;

/** Set for the tab by {@link browseWithoutApp}. */
const NO_APP_KEY = 'portal-browse-without-app';

interface StoredConn {
  host: string;
  port: number;
  token: string;
  name: string;
}

interface MobileStatus {
  connected: boolean;
  host: string | null;
  port: number | null;
  name: string | null;
  caps: string[];
}

function loadConn(): StoredConn | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredConn) : null;
  } catch {
    return null;
  }
}

function saveConn(conn: StoredConn | null): void {
  try {
    if (conn) localStorage.setItem(STORAGE_KEY, JSON.stringify(conn));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private-mode/quota: the connection just won't survive a reload.
  }
}

/** `[host]:port` for an IPv6 literal, `host:port` otherwise — mirrors Rust's `hostport()`. */
function hostport(host: string, port: number): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]:${port}` : `${host}:${port}`;
}

/** Non-2xx `/rpc` or `/whoami` reply text. The daemon answers `{"error": "<sentence>"}`; the
 * sentence is what Tauri's own `invoke` rejects with, so that is what a caller gets here too.
 * A body that is not that shape is handed on as it came. Mirrors `rpc_error()`. */
function rpcError(status: number, body: string): string {
  if (!body.trim()) return `daemon answered HTTP ${status}`;
  try {
    const v: unknown = JSON.parse(body);
    if (v !== null && typeof v === 'object' && 'error' in v) {
      const sentence = v.error;
      if (typeof sentence === 'string' && sentence.trim()) return sentence;
    }
  } catch {
    // Not JSON: a proxy's HTML or plain text. Show it as is.
  }
  return body;
}

/** The dev server's own answer while the dev app is not running (`toDevDaemon` in vite.config.ts). */
function devAppIsDown(headers: { get(name: string): string | null }): boolean {
  return headers.get('x-portal-daemon') === 'down';
}

/** Mirrors Rust's `pair_error()`. */
function pairError(status: number): string {
  switch (status) {
    case 403:
      return 'pairing was denied on the desktop';
    case 408:
      return 'nobody answered the pairing request on the desktop in time';
    case 429:
      return 'too many pairing attempts; wait a minute and retry';
    default:
      return `pairing failed: desktop answered HTTP ${status}`;
  }
}

/** What `mobile://control-error` carries for one `/control` frame: the daemon's `{t:"error"}`
 * refusals only, re-emitted as just `{t, message}` with the message capped — the daemon chooses
 * the frame, so nothing else in it is handed on. `hello` and the fanout it forwards are already
 * delivered by `/events`. Mirrors `control_error()` in `mobile/src-tauri/src/lib.rs`. */
function controlError(data: string): { t: 'error'; message: string } | null {
  try {
    const frame = JSON.parse(data) as { t?: unknown; message?: unknown } | null;
    if (frame?.t !== 'error') return null;
    const message = typeof frame.message === 'string' ? frame.message : '';
    return { t: 'error', message: [...message].slice(0, CONTROL_ERROR_MAX).join('') };
  } catch {
    return null;
  }
}

/** A `/whoami` 401: the token was revoked on the desktop. */
class Revoked extends Error {}

async function whoami(conn: StoredConn): Promise<{ name: string; caps: string[] }> {
  let res: Response;
  try {
    res = await fetch(`http://${hostport(conn.host, conn.port)}/whoami`, {
      headers: { Authorization: `Bearer ${conn.token}` },
    });
  } catch (e) {
    throw new Error(`cannot reach ${conn.host}:${conn.port}: ${String(e)}`, { cause: e });
  }
  const body = await res.text();
  if (!res.ok) {
    const msg = rpcError(res.status, body);
    throw res.status === 401 ? new Revoked(msg) : new Error(msg);
  }
  let v: { name?: string; caps?: string[] };
  try {
    v = JSON.parse(body);
  } catch (e) {
    throw new Error(`bad /whoami reply: ${String(e)}`, { cause: e });
  }
  return { name: v.name ?? 'Portal Desktop', caps: Array.isArray(v.caps) ? v.caps : [] };
}

/** Registers callbacks under the numeric ids `transformCallback` hands out — the
 * `window.__TAURI_INTERNALS__` half of `@tauri-apps/api/core`'s `Channel`/event plumbing. */
class CallbackRegistry {
  private next = 1;
  private readonly callbacks = new Map<number, (payload: unknown) => void>();
  private readonly once = new Set<number>();

  transformCallback(callback: (payload: unknown) => void, once = false): number {
    const id = this.next++;
    this.callbacks.set(id, callback);
    if (once) this.once.add(id);
    return id;
  }

  unregisterCallback(id: number): void {
    this.callbacks.delete(id);
    this.once.delete(id);
  }

  call(id: number, payload: unknown): void {
    const cb = this.callbacks.get(id);
    if (!cb) return;
    cb(payload);
    if (this.once.has(id)) this.unregisterCallback(id);
  }
}

class Bridge {
  private readonly registry = new CallbackRegistry();
  private readonly listenersByEvent = new Map<string, Set<number>>();
  private caps: string[] = [];
  private live = false;
  private generation = 0;
  private socket: WebSocket | null = null;
  /** Set by `follow`: used instead of a paired connection, and never stored. */
  private fixed: StoredConn | null = null;
  /** The one `/control` socket: opened by the first `mobile_control_send`, reused until it closes. */
  private control: WebSocket | null = null;
  /** Frames sent while it is still opening — a socket cannot `send()` before `open`. */
  private controlQueue: string[] = [];
  /** When a `/control` socket last closed without ever opening (its handshake failed); see `controlSend`. */
  private controlFailedAt = -Infinity;
  /** Calls held by `untilLive`. */
  private readonly held = new Set<() => void>();

  /** `transformCallback(response)` → `{event, id, payload}`, same shape the real Tauri
   * webview delivers to a `listen()` handler (see `connection.svelte.ts`'s `e.payload`). */
  private emit(event: string, payload: unknown): void {
    const ids = this.listenersByEvent.get(event);
    if (!ids) return;
    for (const id of [...ids]) this.registry.call(id, { event, id, payload });
  }

  status(): MobileStatus {
    const conn = this.fixed ?? loadConn();
    return {
      connected: conn !== null && this.live,
      host: conn?.host ?? null,
      port: conn?.port ?? null,
      name: conn?.name ?? null,
      caps: this.caps,
    };
  }

  private setLive(live: boolean): void {
    if (live === this.live) return;
    this.live = live;
    if (live) this.releaseHeld();
    this.emit('mobile://connection', this.status());
  }

  private releaseHeld(): void {
    for (const release of [...this.held]) release();
  }

  /** Resolves once the daemon is back, or after `ms`. */
  private untilLive(ms: number): Promise<void> {
    if (this.live) return Promise.resolve();
    return new Promise((resolve) => {
      const release = () => {
        clearTimeout(timer);
        this.held.delete(release);
        resolve();
      };
      const timer = setTimeout(release, ms);
      this.held.add(release);
    });
  }

  /** Stop the bridge and forget the connection — mirrors Rust's `Mobile::clear`. */
  clear(): void {
    this.generation++;
    this.fixed = null;
    this.socket?.close();
    this.socket = null;
    this.closeControl();
    this.caps = [];
    this.live = false;
    this.releaseHeld();
    saveConn(null);
    this.emit('mobile://connection', this.status());
  }

  /** A page the daemon takes as this PC: there is no token to pair for. `up` is whether it
   * answered just now. */
  follow(conn: StoredConn, up: boolean): void {
    this.fixed = conn;
    this.live = up;
    void this.run(conn, this.generation);
  }

  /** Store `conn`, persist it, (re)start the events bridge — mirrors Rust's `Mobile::set`. */
  set(conn: StoredConn): void {
    this.generation++;
    this.socket?.close();
    this.socket = null;
    this.closeControl(); // its socket carries the old token
    this.live = false;
    saveConn(conn);
    this.emit('mobile://connection', this.status());
    void this.run(conn, this.generation);
  }

  /** whoami + events socket, forever, with capped backoff. Mirrors Rust's `bridge()`/`run_socket()`.
   *
   * One gap vs. the Rust client: a browser `WebSocket` never exposes the handshake's HTTP
   * status, so a revoked token can't be told apart from an ordinary drop when the daemon
   * closes the socket (it does so on revoke, caps change and expiry) — both just retry. The
   * next retry's `whoami()` call (still run before every reconnect) catches the revocation
   * and clears, same as Rust, just up to one backoff step later. ponytail: acceptable gap,
   * no browser API closes it. */
  private async run(conn: StoredConn, gen: number): Promise<void> {
    let delay = 1000;
    while (gen === this.generation) {
      try {
        const who = await whoami(conn);
        if (gen !== this.generation) return; // a newer set()/clear() won overlapping this await
        this.caps = who.caps;
      } catch (e) {
        if (gen !== this.generation) return;
        if (e instanceof Revoked) return this.clear();
        this.setLive(false);
        delay = Math.min(delay * 2, this.fixed ? FOLLOW_RETRY_MS : 30_000);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      const closedCleanly = await this.runSocket(conn, gen);
      if (gen !== this.generation) return;
      this.setLive(false);
      delay = closedCleanly ? 1000 : Math.min(delay * 2, this.fixed ? FOLLOW_RETRY_MS : 30_000);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  /** One WebSocket lifetime: resolves `true` once it opened at all (a connect failure
   * resolves `false`, so the backoff above only grows on a connection that never opened). */
  private runSocket(conn: StoredConn, gen: number): Promise<boolean> {
    return new Promise((resolve) => {
      const url = `ws://${hostport(conn.host, conn.port)}/events?token=${encodeURIComponent(conn.token)}`;
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch {
        return resolve(false); // bad URL / SecurityError — same as Rust's Stop::Other, just retry
      }
      this.socket = socket;
      let opened = false;
      socket.onopen = () => {
        if (gen !== this.generation) return socket.close();
        opened = true;
        this.setLive(true);
      };
      socket.onmessage = (ev) => {
        if (gen !== this.generation) return;
        try {
          const frame = JSON.parse(ev.data as string) as { event?: string; payload?: unknown };
          if (typeof frame.event === 'string') this.emit(frame.event, frame.payload);
        } catch {
          // Not a frame we understand — drop it.
        }
      };
      socket.onclose = () => {
        if (this.socket === socket) this.socket = null;
        resolve(opened);
      };
      socket.onerror = () => {
        /* onclose always follows; nothing to do here. */
      };
    });
  }

  /** Drop the `/control` socket and anything still queued for it. */
  private closeControl(): void {
    const socket = this.control;
    this.control = null; // first, so its `close` event reads as deliberate, not as a failed open
    this.controlQueue = [];
    socket?.close();
  }

  /** `mobile_control_send`, mirroring the Rust shell's `queue_control`/`open_control`:
   * fire-and-forget — queue the frame and return, never wait on the network. Opens the
   * socket if none is live; one that closed (the daemon drops it on revoke, caps change and
   * expiry) is replaced by the next call. A revoked token can't be told from any other
   * failed handshake here (see `run`), so a handshake that fails is not retried for
   * `CONTROL_RETRY_MS` (a timestamp, no timer): without that, a trackpad drag would open a
   * WebSocket per frame until `run`'s `whoami()` clears the connection. */
  controlSend(frame: unknown): void {
    const conn = loadConn();
    if (!conn) throw 'not connected to a Portal Desktop';
    const text = JSON.stringify(frame);
    if (!this.control && Date.now() - this.controlFailedAt < CONTROL_RETRY_MS) {
      throw 'the control socket failed to open; try again shortly';
    }
    const socket = this.control ?? this.openControl(conn);
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(text);
    } else if (this.controlQueue.length < CONTROL_QUEUE) {
      this.controlQueue.push(text);
    } else {
      throw 'the control socket is backed up';
    }
  }

  private openControl(conn: StoredConn): WebSocket {
    // A handshake can't carry an `Authorization` header, so the token rides the query, as on /events.
    const url = `ws://${hostport(conn.host, conn.port)}/control?token=${encodeURIComponent(conn.token)}`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch (e) {
      throw `cannot reach ${conn.host}:${conn.port}: ${String(e)}`; // bad URL / SecurityError
    }
    this.control = socket;
    let opened = false;
    socket.onopen = () => {
      opened = true;
      for (const text of this.controlQueue.splice(0)) socket.send(text);
    };
    socket.onmessage = (ev) => {
      const err = controlError(ev.data as string);
      if (err) this.emit('mobile://control-error', err);
    };
    socket.onclose = () => {
      if (this.control !== socket) return; // already replaced or cleared
      this.control = null;
      this.controlQueue = [];
      if (!opened) this.controlFailedAt = Date.now();
    };
    socket.onerror = () => {
      /* onclose always follows; nothing to do here. */
    };
    return socket;
  }

  listen(event: string, handlerId: number): number {
    let ids = this.listenersByEvent.get(event);
    if (!ids) {
      ids = new Set();
      this.listenersByEvent.set(event, ids);
    }
    ids.add(handlerId);
    return handlerId; // the eventId `_unlisten` is handed back later
  }

  unlisten(event: string, eventId: number): void {
    this.listenersByEvent.get(event)?.delete(eventId);
    this.registry.unregisterCallback(eventId);
  }

  transformCallback(callback: (payload: unknown) => void, once?: boolean): number {
    return this.registry.transformCallback(callback, once);
  }

  unregisterCallback(id: number): void {
    this.registry.unregisterCallback(id);
  }

  async pair(host: string, port: number, device: string): Promise<MobileStatus> {
    let res: Response;
    try {
      res = await fetch(`http://${hostport(host, port)}/pair/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device }),
      });
    } catch (e) {
      throw new Error(`cannot reach ${host}:${port}: ${String(e)}`, { cause: e });
    }
    if (!res.ok) throw new Error(pairError(res.status));
    let v: { token?: string; name?: string; port?: number };
    try {
      v = JSON.parse(await res.text());
    } catch (e) {
      throw new Error(`bad pairing reply: ${String(e)}`, { cause: e });
    }
    if (!v.token) throw new Error('pairing reply had no token');
    this.set({ host, port: v.port ?? port, token: v.token, name: v.name ?? 'Portal Desktop' });
    return this.status();
  }

  async connect(host: string, port: number, token: string): Promise<MobileStatus> {
    const who = await whoami({ host, port, token, name: '' });
    this.set({ host, port, token, name: who.name });
    return this.status();
  }

  async forward(cmd: string, args: unknown, holdUntil = Date.now() + HOLD_MS): Promise<unknown> {
    const conn = this.fixed ?? loadConn();
    if (!conn) throw 'not connected to a Portal Desktop';
    let res: Response;
    try {
      res = await fetch(`http://${hostport(conn.host, conn.port)}/rpc/${cmd}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${conn.token}` },
        body: JSON.stringify(args ?? {}),
      });
    } catch (e) {
      throw `cannot reach ${conn.host}:${conn.port}: ${String(e)}`;
    }
    if (this.fixed && devAppIsDown(res.headers) && Date.now() < holdUntil) {
      // Answered by the dev server: the call never reached the app, so it is safe to send again.
      this.setLive(false);
      this.socket?.close();
      await this.untilLive(holdUntil - Date.now());
      return this.forward(cmd, args, holdUntil);
    }
    const body = await res.text();
    // Only clear when this request's token is still the connection's current one.
    // A 401 for a token already replaced by a re-pair must not wipe the fresh
    // connection (the /control reset(Some(token)) and /events generation guards
    // protect their paths the same way; forward() is the untracked one-shot).
    if (res.status === 401 && loadConn()?.token === conn.token) this.clear();
    if (!res.ok) throw rpcError(res.status, body);
    if (!body) return null;
    try {
      return JSON.parse(body);
    } catch (e) {
      throw `bad reply: ${String(e)}`;
    }
  }
}

const need = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v) throw `missing \`${name}\``;
  return v;
};

async function local(bridge: Bridge, cmd: string, args: Record<string, unknown>): Promise<unknown> {
  switch (cmd) {
    case 'mobile_status':
      return bridge.status();
    case 'mobile_disconnect':
      bridge.clear();
      return bridge.status();
    case 'mobile_discover':
      return [];
    case 'mobile_control_send':
      if (args.frame == null) throw 'missing `frame`';
      bridge.controlSend(args.frame);
      return null;
    case 'mobile_connect': {
      const host = need(args.host, 'host');
      if (typeof args.port !== 'number') throw 'missing `port`';
      const token = need(args.token, 'token');
      return bridge.connect(host, args.port, token).catch((e: unknown) => {
        throw e instanceof Error ? e.message : e;
      });
    }
    case 'mobile_pair': {
      const host = need(args.host, 'host');
      if (typeof args.port !== 'number') throw 'missing `port`';
      const device = need(args.device, 'device');
      return bridge.pair(host, args.port, device).catch((e: unknown) => {
        throw e instanceof Error ? e.message : e;
      });
    }
    default:
      throw `unknown command ${cmd}`;
  }
}

/** True once {@link installBrowserShim} has actually installed the shim — i.e. this is
 * the thin-client build running in a plain browser, not the real Android Tauri runtime.
 * `/connect` reads this to know a daemon's host:port can only ever be its own origin
 * (the release daemon has no CORS layer, so any other origin's `fetch` fails before it
 * leaves; the dev daemon answers only loopback pages, which `follow` below uses). */
export let isBrowserClient = false;

/** Plugin subscriptions have nothing behind them in a browser; refusing them only throws. */
const PLUGIN_LISTENER = /^plugin:[\w-]+\|(register|remove)_?[lL]istener/;

/** What is behind this page's own origin: `up`, a daemon that takes the page as this PC, so
 * there is nothing to pair (only the dev daemon does, reached through the dev server's forward
 * in vite.config.ts; the release daemon answers `local: false` to any page); `down`, the dev
 * server with no dev app running yet; `none`, nothing that will ever answer it. */
function daemonAtOrigin(): 'up' | 'down' | 'none' {
  if (!isMobileShell && import.meta.env.MODE !== 'development') return 'none';
  // Synchronous on purpose: the internals must exist before anything else runs.
  try {
    const probe = new XMLHttpRequest();
    probe.open('GET', '/whoami', false);
    probe.send();
    if (devAppIsDown({ get: (name) => probe.getResponseHeader(name) })) return 'down';
    if (probe.status !== 200) return 'none';
    return (JSON.parse(probe.responseText) as { local?: boolean }).local ? 'up' : 'none';
  } catch {
    return 'none';
  }
}

/** Load the UI with nothing behind it, for this tab, until it is next loaded with the dev app up. */
export function browseWithoutApp(): void {
  sessionStorage.setItem(NO_APP_KEY, '1');
  window.location.reload();
}

/** The desktop build opened in a plain browser with no daemon: there is no Rust behind it,
 * but `@tauri-apps/api` reads `__TAURI_INTERNALS__` unchecked. This stands in just enough
 * for listeners to subscribe to nothing and `invoke()` to reject with the reason.
 * `__PORTAL_NO_BACKEND__` keeps `isTauriEnvironment()` false. */
function installNoBackendStub(): void {
  let id = 0;
  Object.assign(window, {
    __PORTAL_NO_BACKEND__: true,
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => ++id,
      unregisterCallback: () => {},
      invoke: (cmd: string) =>
        cmd.startsWith('plugin:event|') || PLUGIN_LISTENER.test(cmd)
          ? Promise.resolve(++id)
          : Promise.reject(new Error(`"${cmd}" needs the desktop app (pnpm tauri:dev)`)),
    },
  });
}

/** Installs `window.__TAURI_INTERNALS__` when nothing is there already — i.e. never on a
 * real Tauri runtime: the full shim in the thin-client build and on the dev server (which
 * waits for a dev app that is not up yet), the no-backend stub otherwise. Call once, as early as possible (before any
 * `invoke()`/`listen()` can fire). */
export function installBrowserShim(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as {
    __TAURI_INTERNALS__?: unknown;
    __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown;
  };
  if (w.__TAURI_INTERNALS__) return;
  const daemon = daemonAtOrigin();
  const thisPc =
    daemon === 'up' || (daemon === 'down' && !isMobileShell && !sessionStorage.getItem(NO_APP_KEY));
  if (!isMobileShell && !thisPc) return installNoBackendStub();
  isBrowserClient = true;

  const bridge = new Bridge();
  const saved = loadConn();
  if (thisPc) {
    const { hostname: host, port } = window.location;
    bridge.follow({ host, port: Number(port), token: '', name: 'This PC' }, daemon === 'up');
  } else if (saved) bridge.set(saved); // mirrors Rust's setup(): read connection.json, reconnect

  // `@tauri-apps/api/event`'s `_unlisten` calls this directly (ahead of the
  // `plugin:event|unlisten` invoke below) rather than going through `invoke` for it.
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (event: string, eventId: number) => bridge.unlisten(event, eventId),
  };

  w.__TAURI_INTERNALS__ = {
    invoke(cmd: string, args: unknown = {}, _options?: unknown): Promise<unknown> {
      const a = (args ?? {}) as Record<string, unknown>;
      if (cmd === 'plugin:event|listen') {
        const { event, handler } = a as { event: string; handler: number };
        return Promise.resolve(bridge.listen(event, handler));
      }
      if (cmd === 'plugin:event|unlisten') {
        const { event, eventId } = a as { event: string; eventId: number };
        bridge.unlisten(event, eventId);
        return Promise.resolve(null);
      }
      if (cmd.startsWith('mobile_')) return local(bridge, cmd, a);
      if (PLUGIN_LISTENER.test(cmd)) return Promise.resolve(0);
      if (!isForwardableCommand(cmd)) {
        return Promise.reject(`command "${cmd}" has no browser client equivalent`);
      }
      return bridge.forward(cmd, args);
    },
    transformCallback(callback: (payload: unknown) => void, once?: boolean): number {
      return bridge.transformCallback(callback, once);
    },
    unregisterCallback(id: number): void {
      bridge.unregisterCallback(id);
    },
  };
}

installBrowserShim();
