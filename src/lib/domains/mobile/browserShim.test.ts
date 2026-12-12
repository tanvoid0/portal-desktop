import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'portal-client-connection';
const CONN = { host: '10.0.0.5', port: 18420, token: 'tok_abc', name: 'PC' };

/** The slice of `WebSocket` the shim touches, driven by hand. */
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
}

interface Internals {
  invoke(cmd: string, args?: unknown): Promise<unknown>;
  transformCallback(cb: (e: { payload: unknown }) => void): number;
}

/** A fresh shim over a fake `localStorage`/`WebSocket`; nothing is paired until a test stores a connection. */
async function install() {
  vi.resetModules();
  vi.stubEnv('VITE_PORTAL_MOBILE', '1');
  vi.stubGlobal('window', {});
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('WebSocket', FakeSocket);
  await import('./browserShim');
  const tauri = (window as unknown as { __TAURI_INTERNALS__: Internals }).__TAURI_INTERNALS__;
  const pair = () => store.set(KEY, JSON.stringify(CONN));
  const send = (frame?: unknown) => tauri.invoke('mobile_control_send', { frame });
  return { tauri, pair, send };
}

describe('mobile_control_send in the browser client', () => {
  beforeEach(() => {
    FakeSocket.all = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('refuses without a connection or a frame, and opens nothing', async () => {
    const { pair, send } = await install();
    await expect(send({ t: 'ping' })).rejects.toBe('not connected to a Portal Desktop');
    pair();
    await expect(send()).rejects.toBe('missing `frame`');
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('opens one /control socket lazily, queues until it is open, then reuses it', async () => {
    const { pair, send } = await install();
    pair();

    // Returns at once with the socket still connecting.
    await expect(send({ t: 'mouse_move', dx: 50, dy: 0 })).resolves.toBeNull();
    await send({ t: 'mouse_move', dx: 1, dy: 1 });
    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0].url).toBe('ws://10.0.0.5:18420/control?token=tok_abc');
    expect(FakeSocket.all[0].sent).toEqual([]);

    FakeSocket.all[0].open();
    expect(FakeSocket.all[0].sent).toEqual([
      '{"t":"mouse_move","dx":50,"dy":0}',
      '{"t":"mouse_move","dx":1,"dy":1}',
    ]);
    await send({ t: 'tap', key: 'a' });
    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0].sent).toHaveLength(3);
  });

  it('holds at most 64 frames for a socket that is still opening', async () => {
    const { pair, send } = await install();
    pair();
    for (let i = 0; i < 64; i++) await send({ t: 'mouse_move', dx: i, dy: 0 });
    await expect(send({ t: 'x' })).rejects.toBe('the control socket is backed up');
    FakeSocket.all[0].open();
    expect(FakeSocket.all[0].sent).toHaveLength(64);
  });

  it('re-emits only {t:"error"} frames as mobile://control-error, as {t, message} capped', async () => {
    const { tauri, pair, send } = await install();
    pair();
    const seen: unknown[] = [];
    const handler = tauri.transformCallback((e) => seen.push(e.payload));
    await tauri.invoke('plugin:event|listen', { event: 'mobile://control-error', handler });

    await send({ t: 'ping' });
    const socket = FakeSocket.all[0];
    socket.open();
    socket.receive('{"t":"hello","name":"PC"}');
    socket.receive('{"event":"coder://change","payload":{}}'); // the fanout, already on /events
    socket.receive('{"t":"pong","seq":1}');
    socket.receive('not json');
    socket.receive('null');
    expect(seen).toEqual([]);

    // The daemon chooses the frame: only `t` and a capped string `message` reach the page.
    socket.receive(
      '{"t":"error","message":"this device is not permitted to send input","extra":{"x":1}}'
    );
    socket.receive(JSON.stringify({ t: 'error', message: 'é'.repeat(250) }));
    socket.receive('{"t":"error","message":{"a":1}}');
    expect(seen).toEqual([
      { t: 'error', message: 'this device is not permitted to send input' },
      { t: 'error', message: 'é'.repeat(200) },
      { t: 'error', message: '' },
    ]);
  });

  it('reopens after the daemon closes it, and closes on disconnect', async () => {
    const { tauri, pair, send } = await install();
    pair();
    await send({ t: 'a' });
    FakeSocket.all[0].open();
    FakeSocket.all[0].close(); // dropped: revoked, caps changed or expired

    await send({ t: 'b' });
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].open();
    expect(FakeSocket.all[1].sent).toEqual(['{"t":"b"}']); // nothing stale replayed

    await tauri.invoke('mobile_disconnect');
    expect(FakeSocket.all[1].readyState).toBe(3);
    await expect(send({ t: 'c' })).rejects.toBe('not connected to a Portal Desktop');
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('does not retry a handshake that failed for a second, but replaces a socket that had opened', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { pair, send } = await install();
    pair();
    await send({ t: 'a' });
    FakeSocket.all[0].close(); // refused or revoked: closed without ever opening

    // A trackpad drag keeps sending: no new handshake per frame.
    for (let i = 0; i < 5; i++) {
      await expect(send({ t: 'b' })).rejects.toBe(
        'the control socket failed to open; try again shortly'
      );
    }
    expect(FakeSocket.all).toHaveLength(1);

    vi.setSystemTime(1_001_001);
    await send({ t: 'c' });
    expect(FakeSocket.all).toHaveLength(2);

    // A socket that did open and was then dropped is replaced at once: only a failed open backs off.
    FakeSocket.all[1].open();
    FakeSocket.all[1].close();
    await send({ t: 'd' });
    expect(FakeSocket.all).toHaveLength(3);
  });
});

describe('a refused command in the browser client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** One `/rpc` reply with this status and body, asked for as `agents_set_model`. */
  async function refusedWith(status: number, body: string): Promise<unknown> {
    const { tauri, pair } = await install();
    pair();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status, text: async () => body }))
    );
    return tauri.invoke('agents_set_model', { runId: 'r', model: 'x' }).then(
      () => 'resolved',
      (e: unknown) => e
    );
  }

  it("rejects with the daemon's sentence, not its JSON body", async () => {
    expect(await refusedWith(500, '{"error":"Model \'x\' not found"}')).toBe("Model 'x' not found");
    expect(
      await refusedWith(403, '{"error":"this device is not permitted","capability":"coder"}')
    ).toBe('this device is not permitted');
  });

  it('hands on any body that is not {"error": <sentence>} as it came', async () => {
    expect(await refusedWith(502, '<html>Bad gateway</html>')).toBe('<html>Bad gateway</html>');
    expect(await refusedWith(500, '{"error":{"code":1}}')).toBe('{"error":{"code":1}}');
    expect(await refusedWith(500, '{"error":"  "}')).toBe('{"error":"  "}');
    expect(await refusedWith(500, 'null')).toBe('null');
    expect(await refusedWith(503, '  ')).toBe('daemon answered HTTP 503');
  });
});

describe('the desktop UI in a browser, on the dev server', () => {
  /** What the dev server answers: its own "the dev app is not running", or the app's reply. */
  let up = false;
  let flags: Map<string, string>;
  const reply = (body: unknown) => ({
    ok: up,
    status: up ? 200 : 503,
    headers: { get: (n: string) => (n === 'x-portal-daemon' && !up ? 'down' : null) },
    text: async () => JSON.stringify(up ? body : { error: "Portal's dev app isn't running" }),
  });

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    flags = new Map();
    vi.resetModules();
    vi.stubEnv('VITE_PORTAL_MOBILE', '');
    vi.stubEnv('MODE', 'development');
    vi.stubGlobal('window', { location: { hostname: 'localhost', port: '1420' } });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => flags.get(k) ?? null });
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        status = up ? 200 : 503;
        responseText = JSON.stringify({ local: true });
        open() {}
        send() {}
        getResponseHeader = (n: string) => reply(null).headers.get(n);
      }
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        reply(url.endsWith('/whoami') ? { name: 'PC', caps: [] } : { theme: 'dark' })
      )
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function load() {
    const shim = await import('./browserShim');
    const w = window as unknown as { __TAURI_INTERNALS__: Internals };
    const connected = async () =>
      ((await w.__TAURI_INTERNALS__.invoke('mobile_status')) as { connected: boolean }).connected;
    return { shim, tauri: w.__TAURI_INTERNALS__, connected };
  }

  it('loaded with no dev app, waits for it instead of refusing every call', async () => {
    up = false;
    const { shim, tauri, connected } = await load();
    expect(shim.isBrowserClient).toBe(true);
    expect(await connected()).toBe(false);

    const settled = vi.fn();
    const call = tauri.invoke('get_settings_command').finally(settled);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(settled).not.toHaveBeenCalled();

    up = true;
    await vi.advanceTimersByTimeAsync(2000);
    FakeSocket.all.at(-1)!.open();
    expect(await call).toEqual({ theme: 'dark' });
    expect(await connected()).toBe(true);
  });

  it('carries a call across a restart of the dev app', async () => {
    up = true;
    const { tauri, connected } = await load();
    expect(await connected()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    FakeSocket.all[0].open();

    up = false;
    const call = tauri.invoke('get_settings_command');
    await vi.advanceTimersByTimeAsync(5000);
    expect(await connected()).toBe(false);

    up = true;
    await vi.advanceTimersByTimeAsync(2000);
    FakeSocket.all.at(-1)!.open();
    expect(await call).toEqual({ theme: 'dark' });
  });

  it('gives up on a call after two minutes, and says why', async () => {
    up = false;
    const { tauri } = await load();
    const call = tauri.invoke('get_settings_command').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(await call).toBe("Portal's dev app isn't running");
  });

  it('does not send again a call the app itself failed', async () => {
    up = true;
    const { tauri } = await load();
    const fetched = vi.fn(async () => ({
      ok: false,
      status: 502,
      headers: { get: () => null },
      text: async () => '',
    }));
    vi.stubGlobal('fetch', fetched);
    await expect(tauri.invoke('delete_task')).rejects.toBe('daemon answered HTTP 502');
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('browses without data when asked to, until the dev app is up', async () => {
    flags.set('portal-browse-without-app', '1');
    up = false;
    const { shim } = await load();
    expect(shim.isBrowserClient).toBe(false);
    expect(window).toHaveProperty('__PORTAL_NO_BACKEND__', true);
  });
});
