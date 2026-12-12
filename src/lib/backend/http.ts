/**
 * The HTTP + WebSocket transport: `POST /rpc/{command}` for calls, a `/events`
 * socket for events, a `/control` socket for the phone's input frames.
 *
 * ADR-0001 step 5. This replaces `browserShim.ts`, which did the same work by
 * installing a fake `window.__TAURI_INTERNALS__` so that `@tauri-apps/api`
 * would unknowingly call a browser. Nothing imports `@tauri-apps/*` outside
 * `ipc.ts` and `host.ts` any more (`portal/no-tauri-imports`), so there is
 * nothing left to fake: `index.ts` picks this module or `ipc.ts` once, and the
 * page never knows which.
 *
 * What it serves:
 *
 * - **The dev server's page** ("follow" mode). The backend is this page's own
 *   origin, through Vite's proxy, which adds the instance secret — the page
 *   never sees it. There is no pairing and no token.
 * - **A paired browser or the Android thin client**, which keeps
 *   `{host, port, token, name}` in `localStorage` (the Rust shell in
 *   `mobile/src-tauri/src/lib.rs` keeps the same record in a file) and sends a
 *   bearer token on HTTP calls. On `/events` and `/control` that token rides the
 *   socket's first frame rather than the URL (ADR-0001 L2, see `authFrame`).
 *
 * The `mobile_*` commands are answered here, as they were in the shim and as
 * the Rust shell answers them: they are the client's own, in no `#[rpc]`
 * registry. `mobile_discover` is `[]` — a browser has no UDP, and `/connect`
 * takes a host and port by hand.
 *
 * Deliberately kept from the shim rather than redesigned: the pairing and
 * `/whoami` flow, the reconnect backoff, the `/control` queue and its
 * no-retry window, and the rule that a 401 only clears a connection whose
 * token is still the current one.
 */
import {
  BackendError,
  codeForStatus,
  knownCode,
  type BackendErrorCode,
  VAULT_LOCKED_MESSAGE,
} from './errors';
import type { Event, InvokeArgs, UnlistenFn } from './ipc';

const STORAGE_KEY = 'portal-client-connection';

/**
 * The Portal Mobile build (`VITE_PORTAL_MOBILE=1`), whose browser copy is a thin
 * client of a desktop it pairs with. Read here rather than imported from
 * `$lib/domains/mobile/shell` so `$lib/backend` keeps depending on nothing of
 * the app's; ADR-0001 Part 3 §3 gives `isMobileShell` its final home in
 * `$lib/host` in step 6.
 */
const IS_THIN_CLIENT = import.meta.env.VITE_PORTAL_MOBILE === '1';

/** Frames the `/control` socket may hold while it is still opening — mirrors the Rust shell's `CONTROL_QUEUE`. */
const CONTROL_QUEUE = 64;

/** Longest `{t:"error"}` message (in characters) the page is handed — mirrors `CONTROL_ERROR_MAX` in the Rust shell. */
const CONTROL_ERROR_MAX = 200;

/** How long a failed `/control` open is not retried; see {@link HttpTransport.controlSend}. */
const CONTROL_RETRY_MS = 1000;

/**
 * How long a call the backend never received waits for it to come back
 * (ADR-0001 Part 3 §4). Bounded, so a click cannot take effect long after it
 * was made, nor a poll pile up calls without end.
 */
const HOLD_MS = 120_000;

/** How long to wait before sending again when the backend answered `starting` and is up. */
const STARTING_RETRY_MS = 500;

/** How often to look for a dev app that is down. It is on this PC, so no long backoff. */
const FOLLOW_RETRY_MS = 2000;

/** Emitted when the event socket reconnects or reports a gap: everything refetches. */
export const RESYNCED_EVENT = 'backend://resynced';

/** The backend's own notice that a slow socket missed frames (`daemon/mod.rs`). */
const LAGGED_EVENT = 'events://lagged';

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

/**
 * The failure a non-2xx `/rpc` reply stands for. The daemon answers
 * `{"error": "<sentence>", "code": "<name>"}`; the sentence is what Tauri's own
 * `invoke` rejects with, so that is the message either transport throws, and
 * the code is what a caller switches on. A reply with no code (an older build,
 * or a proxy answering for itself) is read from its status.
 */
function rpcFailure(status: number, body: string, command: string): BackendError {
  const fallback: BackendErrorCode = codeForStatus(status);
  if (!body.trim()) {
    return new BackendError(fallback, `daemon answered HTTP ${status}`, command);
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed !== null && typeof parsed === 'object') {
      const { error, code } = parsed as { error?: unknown; code?: unknown };
      if (typeof error === 'string' && error.trim()) {
        const named = knownCode(code);
        // A 500 whose text is the vault one is `vault_locked` even from a build
        // that sends no code: the unlock button hangs off exactly that.
        const inferred: BackendErrorCode = error.includes(VAULT_LOCKED_MESSAGE)
          ? 'vault_locked'
          : fallback;
        return new BackendError(named ?? inferred, error, command);
      }
    }
  } catch {
    // Not JSON: a proxy's HTML or plain text. Show it as it came.
  }
  return new BackendError(fallback, body, command);
}

/** The dev server's own answer while the dev app is not running (`toDevDaemon` in `vite.config.ts`). */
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

/** The socket's first frame: ADR-0001 L2 moved the pairing token out of the URL,
 * where it landed in `Referer`, in a proxy's log and in any request line someone
 * records. The daemon still honours `?token=` until the Android app has shipped the
 * frame, but nothing this client builds carries one. A page the daemon takes as this
 * PC has no token and needs none: its secret rode the handshake's headers. */
function authFrame(token: string): string {
  return JSON.stringify({ t: 'auth', token });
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
    const failure = rpcFailure(res.status, body, 'whoami');
    throw res.status === 401 ? new Revoked(failure.message) : failure;
  }
  let v: { name?: string; caps?: string[] };
  try {
    v = JSON.parse(body);
  } catch (e) {
    throw new Error(`bad /whoami reply: ${String(e)}`, { cause: e });
  }
  return { name: v.name ?? 'Portal Desktop', caps: Array.isArray(v.caps) ? v.caps : [] };
}

type Handler = (event: Event<unknown>) => void;

class HttpTransport {
  private readonly listenersByEvent = new Map<string, Set<Handler>>();
  private nextEventId = 1;
  private caps: string[] = [];
  private live = false;
  private generation = 0;
  private socket: WebSocket | null = null;
  /** True once the event socket has been open at all: a later open is a reconnect, which resyncs. */
  private everLive = false;
  /** Set in follow mode: used instead of a paired connection, and never stored. */
  private fixed: StoredConn | null = null;
  /** The one `/control` socket: opened by the first `mobile_control_send`, reused until it closes. */
  private control: WebSocket | null = null;
  /** Frames sent while it is still opening — a socket cannot `send()` before `open`. */
  private controlQueue: string[] = [];
  /** When a `/control` socket last closed without ever opening (its handshake failed); see `controlSend`. */
  private controlFailedAt = -Infinity;
  /** Calls held by `untilLive`. */
  private readonly held = new Set<() => void>();

  /** Same shape Tauri's `listen()` handler is given, so a caller cannot tell the transports apart. */
  private emit(event: string, payload: unknown): void {
    const handlers = this.listenersByEvent.get(event);
    if (!handlers) return;
    const id = this.nextEventId++;
    for (const handler of [...handlers]) handler({ event, id, payload });
  }

  listen<T>(event: string, handler: (event: Event<T>) => void): UnlistenFn {
    let handlers = this.listenersByEvent.get(event);
    if (!handlers) {
      handlers = new Set();
      this.listenersByEvent.set(event, handlers);
    }
    const entry = handler as Handler;
    handlers.add(entry);
    return () => {
      const current = this.listenersByEvent.get(event);
      current?.delete(entry);
      if (current && current.size === 0) this.listenersByEvent.delete(event);
    };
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
    if (live) {
      // A socket that was up before and is up again means frames were missed
      // while it was down: ADR-0001 Part 3 §5, one `backend://resynced` and the
      // root layout invalidates every query.
      const reconnected = this.everLive;
      this.everLive = true;
      this.releaseHeld();
      if (reconnected) this.emit(RESYNCED_EVENT, { reason: 'reconnected' });
    }
    this.emit('mobile://connection', this.status());
  }

  private releaseHeld(): void {
    for (const release of [...this.held]) release();
  }

  /** Resolves once the backend is back, or after `ms`. */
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

  /** A page the daemon takes as this PC: there is no token to pair for. */
  follow(conn: StoredConn): void {
    this.fixed = conn;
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
   * and clears, same as Rust, just up to one backoff step later. */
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
      const url = `ws://${hostport(conn.host, conn.port)}/events`;
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch {
        return resolve(false); // bad URL / SecurityError — same as Rust's Stop::Other, just retry
      }
      this.socket = socket;
      let opened = false;
      let refused = false;
      socket.onopen = () => {
        if (gen !== this.generation) return socket.close();
        // The token before anything else — the daemon sends no frame until it
        // has one (see `authFrame`).
        if (conn.token) socket.send(authFrame(conn.token));
        opened = true;
        this.setLive(true);
      };
      socket.onmessage = (ev) => {
        if (gen !== this.generation) return;
        try {
          const frame = JSON.parse(ev.data as string) as {
            event?: string;
            payload?: unknown;
            t?: string;
          };
          // The daemon refusing the auth frame — a revoked, expired or unknown
          // token. A close follows; this has to back off like a handshake that
          // never opened rather than reconnect every second for ever.
          if (frame.t === 'error') {
            refused = true;
            return;
          }
          if (typeof frame.event !== 'string') return;
          this.emit(frame.event, frame.payload);
          // The socket has no replay: a gap ends in fresh data, not in a hole.
          // Delivered to its own listeners first (threads catch up by `seq`).
          if (frame.event === LAGGED_EVENT) this.emit(RESYNCED_EVENT, { reason: 'lagged' });
        } catch {
          // Not a frame we understand — drop it.
        }
      };
      socket.onclose = () => {
        if (this.socket === socket) this.socket = null;
        resolve(opened && !refused);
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
    const conn = this.fixed ?? loadConn();
    if (!conn) {
      throw new BackendError(
        'unreachable',
        'not connected to a Portal Desktop',
        'mobile_control_send'
      );
    }
    const text = JSON.stringify(frame);
    if (!this.control && Date.now() - this.controlFailedAt < CONTROL_RETRY_MS) {
      throw new BackendError(
        'unreachable',
        'the control socket failed to open; try again shortly',
        'mobile_control_send'
      );
    }
    const socket = this.control ?? this.openControl(conn);
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(text);
    } else if (this.controlQueue.length < CONTROL_QUEUE) {
      this.controlQueue.push(text);
    } else {
      throw new BackendError(
        'unreachable',
        'the control socket is backed up',
        'mobile_control_send'
      );
    }
  }

  private openControl(conn: StoredConn): WebSocket {
    // A handshake can't carry an `Authorization` header, so the token rides the
    // socket's first frame, as on /events (see `authFrame`).
    const url = `ws://${hostport(conn.host, conn.port)}/control`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch (e) {
      throw new BackendError(
        'unreachable',
        `cannot reach ${conn.host}:${conn.port}: ${String(e)}`,
        'mobile_control_send',
        { cause: e }
      );
    }
    this.control = socket;
    let opened = false;
    socket.onopen = () => {
      opened = true;
      if (conn.token) socket.send(authFrame(conn.token));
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

  async pair(host: string, port: number, device: string): Promise<MobileStatus> {
    let res: Response;
    try {
      res = await fetch(`http://${hostport(host, port)}/pair/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device }),
      });
    } catch (e) {
      throw new BackendError(
        'unreachable',
        `cannot reach ${host}:${port}: ${String(e)}`,
        'mobile_pair',
        { cause: e }
      );
    }
    if (!res.ok) {
      throw new BackendError(codeForStatus(res.status), pairError(res.status), 'mobile_pair');
    }
    let v: { token?: string; name?: string; port?: number };
    try {
      v = JSON.parse(await res.text());
    } catch (e) {
      throw new BackendError('command_failed', `bad pairing reply: ${String(e)}`, 'mobile_pair', {
        cause: e,
      });
    }
    if (!v.token) {
      throw new BackendError('command_failed', 'pairing reply had no token', 'mobile_pair');
    }
    this.set({ host, port: v.port ?? port, token: v.token, name: v.name ?? 'Portal Desktop' });
    return this.status();
  }

  async connect(host: string, port: number, token: string): Promise<MobileStatus> {
    const who = await whoami({ host, port, token, name: '' });
    this.set({ host, port, token, name: who.name });
    return this.status();
  }

  /**
   * One `POST /rpc/{command}`.
   *
   * ADR-0001 Part 3 §4, the resend rule: a call the backend provably never
   * received (`backend_down` — the dev server answered for it — or `starting`)
   * is held and sent again, for up to two minutes. Anything else throws: a
   * connection cut mid-call cannot be told from one the backend handled, so
   * resending it could create or delete twice.
   */
  async forward(
    command: string,
    args: InvokeArgs | undefined,
    holdUntil = Date.now() + HOLD_MS
  ): Promise<unknown> {
    const conn = this.fixed ?? loadConn();
    if (!conn) {
      throw new BackendError('unreachable', 'not connected to a Portal Desktop', command);
    }
    let res: Response;
    try {
      res = await fetch(`http://${hostport(conn.host, conn.port)}/rpc/${command}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(conn.token ? { Authorization: `Bearer ${conn.token}` } : {}),
        },
        body: JSON.stringify(args ?? {}),
      });
    } catch (e) {
      throw new BackendError(
        'unreachable',
        `cannot reach ${conn.host}:${conn.port}: ${String(e)}`,
        command,
        { cause: e }
      );
    }

    if (devAppIsDown(res.headers)) {
      // Answered by the dev server: the call never reached the app, so it is safe to send again.
      if (Date.now() >= holdUntil) {
        throw new BackendError(
          'backend_down',
          "Portal's dev app isn't running (pnpm tauri:dev)",
          command
        );
      }
      this.setLive(false);
      this.socket?.close();
      await this.untilLive(holdUntil - Date.now());
      return this.forward(command, args, holdUntil);
    }

    const body = await res.text();
    // Only clear when this request's token is still the connection's current one.
    // A 401 for a token already replaced by a re-pair must not wipe the fresh
    // connection (the /control reset(Some(token)) and /events generation guards
    // protect their paths the same way; forward() is the untracked one-shot).
    if (res.status === 401 && loadConn()?.token === conn.token) this.clear();

    if (!res.ok) {
      const failure = rpcFailure(res.status, body, command);
      if (failure.code === 'starting' && Date.now() < holdUntil) {
        // Up, but not ready: it never ran the command either.
        await new Promise((resolve) => setTimeout(resolve, STARTING_RETRY_MS));
        return this.forward(command, args, holdUntil);
      }
      throw failure;
    }

    if (!body) return null;
    try {
      return JSON.parse(body);
    } catch (e) {
      throw new BackendError('command_failed', `bad reply: ${String(e)}`, command, { cause: e });
    }
  }
}

const transport = new HttpTransport();

const need = (value: unknown, name: string, command: string): string => {
  if (typeof value !== 'string' || !value) {
    throw new BackendError('bad_arguments', `missing \`${name}\``, command);
  }
  return value;
};

const needPort = (value: unknown, command: string): number => {
  if (typeof value !== 'number') {
    throw new BackendError('bad_arguments', 'missing `port`', command);
  }
  return value;
};

/** The client's own commands, answered here. The Rust shell answers the same set. */
async function localCommand(command: string, args: Record<string, unknown>): Promise<unknown> {
  switch (command) {
    case 'mobile_status':
      return transport.status();
    case 'mobile_disconnect':
      transport.clear();
      return transport.status();
    case 'mobile_discover':
      return [];
    case 'mobile_control_send':
      if (args.frame == null) {
        throw new BackendError('bad_arguments', 'missing `frame`', command);
      }
      transport.controlSend(args.frame);
      return null;
    case 'mobile_connect':
      return transport.connect(
        need(args.host, 'host', command),
        needPort(args.port, command),
        need(args.token, 'token', command)
      );
    case 'mobile_pair':
      return transport.pair(
        need(args.host, 'host', command),
        needPort(args.port, command),
        need(args.device, 'device', command)
      );
    default:
      throw new BackendError('unknown_command', `unknown command ${command}`, command);
  }
}

let started = false;

/**
 * Point the transport at a backend. Called before the first call or listener,
 * never by the page.
 *
 * The Android thin client and a paired browser reconnect to what they last
 * paired with; anything else is a page the dev server served, whose backend is
 * its own origin (Vite's proxy forwards `/rpc`, `/events` and `/control` and
 * adds the instance secret). Nothing probes first: while no backend answers,
 * `dev-app-gate.svelte` is the one waiting screen, and calls fail as
 * `unreachable` or wait as `backend_down`.
 */
function start(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (!IS_THIN_CLIENT) {
    const { hostname: host, port } = window.location;
    transport.follow({ host, port: Number(port), token: '', name: 'This PC' });
    return;
  }
  // Mirrors the Rust shell's `setup()`: read the stored connection and reconnect.
  // With none, every call fails "not connected" until `/connect` pairs one.
  const saved = loadConn();
  if (saved) transport.set(saved);
}

export function httpInvoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  start();
  if (command.startsWith('mobile_')) {
    return localCommand(command, (args ?? {}) as Record<string, unknown>) as Promise<T>;
  }
  return transport.forward(command, args) as Promise<T>;
}

export function httpListen<T>(
  event: string,
  handler: (event: Event<T>) => void
): Promise<UnlistenFn> {
  start();
  return Promise.resolve(transport.listen(event, handler));
}
