/**
 * How a script proves itself to a running Portal (ADR-0001 L2). What matters
 * here is what goes out on the wire: the secret from that instance's own
 * `daemon.json` when there is one, nothing at all when the instance is older
 * than the file or has crashed, and no call to a port Portal does not answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FILE = {
  instance: 'com.tanvoid0.portal-desktop',
  port: 18420,
  pid: 4242,
  secret: 'a'.repeat(64),
  version: '1.2.3',
};

const files = new Map();

vi.mock('node:fs', () => ({
  readFileSync: (path) => {
    const hit = [...files].find(([name]) => String(path).includes(name));
    if (!hit) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return JSON.stringify(hit[1]);
  },
  readdirSync: () => [...files.keys()],
  existsSync: () => true,
}));

/** `/health` answers as `instance`; `/rpc/...` answers `ok`, recording headers. */
function stubFetch({ instance = FILE.instance, rpc = { status: 200, body: '"ok"' } } = {}) {
  const sent = [];
  const fetchMock = vi.fn((url, init) => {
    sent.push({ url: String(url), headers: init?.headers ?? {} });
    if (String(url).endsWith('/health')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ name: 'portal-desktop', instance, version: FILE.version }),
      });
    }
    return Promise.resolve({
      ok: rpc.status < 400,
      status: rpc.status,
      json: () => Promise.resolve(JSON.parse(rpc.body)),
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return sent;
}

/** A fresh module, since `discoverDaemon` reads the files each time it is called. */
async function load() {
  vi.resetModules();
  return import('./portal-daemon.mjs');
}

beforeEach(() => {
  files.clear();
  files.set(FILE.instance, FILE);
  vi.spyOn(process, 'kill').mockImplementation(() => true); // the pid is alive
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a script finding the instance it wants', () => {
  it('sends the secret from that instance’s daemon.json', async () => {
    const { rpc } = await load();
    const sent = stubFetch();

    await expect(rpc('get_tasks')).resolves.toBe('ok');
    const call = sent.at(-1);
    expect(call.url).toBe('http://127.0.0.1:18420/rpc/get_tasks');
    expect(call.headers['X-Portal-Secret']).toBe(FILE.secret);
  });

  it('finds an instance by the port it holds, whatever its identifier', async () => {
    files.clear();
    files.set('com.tanvoid0.portal-desktop.dev', { ...FILE, instance: 'x.dev', port: 18421 });
    const { callTarget } = await load();
    stubFetch({ instance: 'x.dev' });

    const found = await callTarget({ port: 18421 });
    expect(found).toMatchObject({ ok: true, proven: true, port: 18421, secret: FILE.secret });
  });

  it('refuses a file whose port another Portal answers on', async () => {
    const { callTarget } = await load();
    stubFetch({ instance: 'com.tanvoid0.portal-desktop.dev' });

    const found = await callTarget({ instance: FILE.instance });
    expect(found).toMatchObject({ ok: false, reason: 'wrong-instance' });
  });

  it('treats a file whose process is gone as no file at all', async () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
    });
    const { discoverDaemon } = await load();
    stubFetch();

    await expect(discoverDaemon({ instance: FILE.instance })).resolves.toMatchObject({
      ok: false,
      reason: 'stale-pid',
    });
  });
});

describe('a release older than daemon.json', () => {
  it('is still called, without a secret — the pass the app still allows and logs', async () => {
    files.clear();
    const { rpc } = await load();
    const sent = stubFetch();

    await expect(rpc('get_tasks')).resolves.toBe('ok');
    const call = sent.at(-1);
    expect(call.url).toBe('http://127.0.0.1:18420/rpc/get_tasks');
    expect(call.headers['X-Portal-Secret']).toBeUndefined();
  });

  it('is not called at all when nothing Portal-shaped answers', async () => {
    files.clear();
    const { rpc } = await load();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('ECONNREFUSED')))
    );

    await expect(rpc('get_tasks')).rejects.toThrow(/not running|nothing Portal-shaped/);
  });
});

describe('the daemon’s own refusal', () => {
  it('comes back with its code, so a caller can tell it from a failed command', async () => {
    const { rpc } = await load();
    stubFetch({
      rpc: {
        status: 401,
        body: JSON.stringify({ error: 'pair this device first', code: 'unauthenticated' }),
      },
    });

    await expect(rpc('get_tasks')).rejects.toMatchObject({
      code: 'unauthenticated',
      status: 401,
    });
  });
});
