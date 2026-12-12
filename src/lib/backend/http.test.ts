/**
 * The HTTP transport (ADR-0001 step 5). Covers the ADR's tests 7 to 9 on this
 * transport: every error code comes back as that code, a call the backend never
 * received is sent again while one that was cut is not, and a gap in events
 * ends in one `backend://resynced`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'portal-client-connection';
const CONN = { host: '10.0.0.5', port: 18420, token: 'tok_abc', name: 'PC' };

/** The slice of `WebSocket` the transport touches, driven by hand. */
class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  receive(data: string) {
    this.onmessage?.({ data });
  }
  static get events(): FakeSocket[] {
    return FakeSocket.all.filter((s) => s.url.includes('/events'));
  }
}

/** The events socket, once `run()`'s `whoami` has resolved and opened it. */
async function eventSocket(): Promise<FakeSocket> {
  for (let i = 0; i < 20 && FakeSocket.events.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const socket = FakeSocket.events.at(-1);
  if (!socket) throw new Error('the transport opened no /events socket');
  return socket;
}

interface Reply {
  status: number;
  body?: string;
  headers?: Record<string, string>;
}

/** A reply per URL fragment; `/rpc/...` replies are taken in order when several are given. */
function stubFetch(replies: { whoami?: Reply; rpc?: Reply[] }) {
  const rpc = [...(replies.rpc ?? [])];
  const calls: string[] = [];
  const fetchMock = vi.fn((url: string, init?: { body?: string }) => {
    calls.push(url);
    const reply = url.includes('/whoami')
      ? (replies.whoami ?? { status: 200, body: JSON.stringify({ name: 'PC', caps: [] }) })
      : (rpc.shift() ?? { status: 200, body: 'null' });
    void init;
    const headers = new Map(
      Object.entries(reply.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
    );
    return Promise.resolve({
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
      text: () => Promise.resolve(reply.body ?? ''),
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

/** A fresh transport. `paired` stores a connection and makes this the thin-client build. */
async function load(paired: boolean) {
  vi.resetModules();
  FakeSocket.all = [];
  const store = new Map<string, string>();
  if (paired) {
    vi.stubEnv('VITE_PORTAL_MOBILE', '1');
    store.set(KEY, JSON.stringify(CONN));
  }
  vi.stubGlobal('window', { location: { hostname: 'localhost', port: '1420' } });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('WebSocket', FakeSocket);
  return { ...(await import('./http')), store };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('a failure carries the backend’s code (ADR test 7)', () => {
  const cases: [number, string | null, string, string][] = [
    [404, 'unknown_command', 'no command `nope`', 'unknown_command'],
    [404, 'desktop_only', 'decrypt_credential is desktop-only', 'desktop_only'],
    [400, 'bad_arguments', 'create_task: bad argument `title`', 'bad_arguments'],
    [403, 'capability_denied', 'this device may not use `tasks.write`', 'capability_denied'],
    [413, 'payload_too_large', 'body over the 2 MiB limit', 'payload_too_large'],
    [500, 'vault_locked', 'Vault is locked', 'vault_locked'],
    [500, 'command_failed', 'get_all_projects: database is locked', 'command_failed'],
    // An older build, or a proxy answering for itself: the status is all there is.
    [400, null, 'bad argument', 'bad_arguments'],
    [413, null, 'too big', 'payload_too_large'],
  ];

  it.each(cases)('HTTP %i %s -> %s', async (status, code, error, expected) => {
    const { httpInvoke } = await load(true);
    stubFetch({ rpc: [{ status, body: JSON.stringify(code ? { error, code } : { error }) }] });
    await expect(httpInvoke('get_all_projects')).rejects.toMatchObject({
      code: expected,
      message: error,
      command: 'get_all_projects',
    });
  });

  it('keeps the vault sentence as `vault_locked` even with no code on the reply', async () => {
    const { httpInvoke } = await load(true);
    stubFetch({ rpc: [{ status: 500, body: JSON.stringify({ error: 'Vault is locked' }) }] });
    // The unlock button hangs off exactly this text; a 500 would otherwise read
    // as `command_failed`.
    await expect(httpInvoke('decrypt_credential')).rejects.toMatchObject({
      code: 'vault_locked',
    });
  });

  it('throws `unreachable` when nothing answers, and does not send the call again', async () => {
    const { httpInvoke } = await load(true);
    const tried: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      tried.push(url);
      return Promise.reject(new Error('Failed to fetch'));
    });
    await expect(httpInvoke('create_task', { title: 'x' })).rejects.toMatchObject({
      code: 'unreachable',
    });
    // ADR-0001 Part 3 §4: a call that may have arrived is never sent twice.
    expect(tried.filter((u) => u.includes('/rpc/')).length).toBe(1);
  });

  it('forgets a connection whose token was refused', async () => {
    const { httpInvoke, store } = await load(true);
    stubFetch({ rpc: [{ status: 401, body: JSON.stringify({ error: 'unauthenticated' }) }] });
    await expect(httpInvoke('get_all_projects')).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    expect(store.get(KEY)).toBeUndefined();
  });
});

describe('a call the dev app never received (ADR test 8)', () => {
  const down = {
    status: 503,
    headers: { 'X-Portal-Daemon': 'down' },
    body: JSON.stringify({ error: "Portal's dev app isn't running (pnpm tauri:dev)" }),
  };

  it('is held and sent again once the app is back', async () => {
    vi.useFakeTimers();
    const { httpInvoke } = await load(false);
    const { calls } = stubFetch({ rpc: [down, { status: 200, body: JSON.stringify(['a']) }] });

    const pending = httpInvoke<string[]>('get_all_projects');
    await vi.advanceTimersByTimeAsync(50);
    // Held: the dev server answered for the app, so the call never ran there.
    expect(calls.filter((u) => u.includes('/rpc/')).length).toBe(1);

    // The transport's own reconnect brings the socket back up.
    await vi.advanceTimersByTimeAsync(5000);
    FakeSocket.events.at(-1)?.open();
    await vi.advanceTimersByTimeAsync(50);

    await expect(pending).resolves.toEqual(['a']);
    expect(calls.filter((u) => u.includes('/rpc/')).length).toBe(2);
  });

  it('gives up as `backend_down` rather than waiting for ever', async () => {
    vi.useFakeTimers();
    const { httpInvoke } = await load(false);
    stubFetch({ rpc: Array.from({ length: 200 }, () => down) });

    const pending = httpInvoke('get_all_projects');
    const settled = pending.then(
      () => 'resolved',
      (e: { code: string }) => e.code
    );
    // Two minutes of holding (HOLD_MS), and nothing came back.
    await vi.advanceTimersByTimeAsync(130_000);
    await expect(settled).resolves.toBe('backend_down');
  });
});

describe('the pairing token rides the first frame (ADR-0001 L2)', () => {
  it('is sent before anything else, and never in the URL', async () => {
    const { httpListen } = await load(true);
    stubFetch({});
    await httpListen('coder://change', () => {});

    const socket = await eventSocket();
    expect(socket.url).toBe('ws://10.0.0.5:18420/events');
    expect(socket.sent).toEqual([]); // nothing before it opened
    socket.open();
    expect(socket.sent).toEqual([JSON.stringify({ t: 'auth', token: CONN.token })]);
  });

  it('is not sent by a page the daemon takes as this PC: it has no token', async () => {
    const { httpListen } = await load(false);
    stubFetch({});
    await httpListen('coder://change', () => {});

    const socket = await eventSocket();
    socket.open();
    expect(socket.sent).toEqual([]);
  });

  it('backs off when the daemon refuses the frame, rather than retrying every second', async () => {
    vi.useFakeTimers();
    const { httpListen } = await load(true);
    stubFetch({});
    await httpListen('coder://change', () => {});

    await vi.advanceTimersByTimeAsync(10);
    const refused = FakeSocket.events.at(-1);
    refused?.open();
    refused?.receive(JSON.stringify({ t: 'error', code: 'unauthenticated', message: 'pair' }));
    refused?.close();

    // A clean close reconnects after 1 s; a refusal has to wait longer than that.
    await vi.advanceTimersByTimeAsync(1200);
    expect(FakeSocket.events.length).toBe(1);
  });
});

describe('a gap in events (ADR test 9)', () => {
  it('turns a `lagged` frame into one `backend://resynced`, after the frame itself', async () => {
    const { httpListen, RESYNCED_EVENT } = await load(false);
    stubFetch({});
    const seen: string[] = [];
    await httpListen('events://lagged', () => seen.push('lagged'));
    await httpListen(RESYNCED_EVENT, () => seen.push('resynced'));

    const socket = await eventSocket();
    socket.open();
    socket.receive(JSON.stringify({ event: 'events://lagged', payload: { skipped: 7 } }));

    expect(seen).toEqual(['lagged', 'resynced']);
  });

  it('resyncs when the socket comes back, but not on its first connection', async () => {
    vi.useFakeTimers();
    const { httpListen, RESYNCED_EVENT } = await load(false);
    stubFetch({});
    let resyncs = 0;
    await httpListen(RESYNCED_EVENT, () => resyncs++);

    await vi.advanceTimersByTimeAsync(10);
    const first = FakeSocket.events.at(-1);
    first?.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(resyncs).toBe(0); // the page loaded with it: nothing was missed

    first?.close();
    await vi.advanceTimersByTimeAsync(5000);
    FakeSocket.events.at(-1)?.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(resyncs).toBe(1);
  });

  it('delivers a backend event to its listeners and stops on unlisten', async () => {
    const { httpListen } = await load(false);
    stubFetch({});
    const payloads: unknown[] = [];
    const unlisten = await httpListen<{ id: string }>('tasks://changed', (e) =>
      payloads.push(e.payload)
    );

    const socket = await eventSocket();
    socket.open();
    socket.receive(JSON.stringify({ event: 'tasks://changed', payload: { id: '1' } }));
    unlisten();
    socket.receive(JSON.stringify({ event: 'tasks://changed', payload: { id: '2' } }));

    expect(payloads).toEqual([{ id: '1' }]);
  });
});

describe('the client’s own commands', () => {
  beforeEach(() => {
    FakeSocket.all = [];
  });

  it('answers mobile_status without the network, and mobile_discover with nothing', async () => {
    const { httpInvoke } = await load(true);
    stubFetch({});
    await expect(httpInvoke('mobile_status')).resolves.toMatchObject({
      connected: false,
      host: CONN.host,
      port: CONN.port,
    });
    await expect(httpInvoke('mobile_discover')).resolves.toEqual([]);
  });

  it('refuses a mobile command that is missing an argument as `bad_arguments`', async () => {
    const { httpInvoke } = await load(true);
    stubFetch({});
    await expect(httpInvoke('mobile_connect', { host: 'x', port: 1 })).rejects.toMatchObject({
      code: 'bad_arguments',
      message: 'missing `token`',
    });
  });
});
