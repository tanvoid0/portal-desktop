import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalOutput } from '../types';

const { listen } = vi.hoisted(() => ({ listen: vi.fn() }));

vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  listen,
}));
vi.mock('$lib/utils/tauri', () => ({ isTauriEnvironment: () => true }));

type TauriDelivery = (event: { payload: unknown }) => void;

/** What Tauri does when the Rust side emits `terminal-output` to a registered listener. */
let deliver: TauriDelivery;

type Bus = typeof import('./terminalOutputBus');

/** The bus under test, so `afterEach` can dispose it (its sweep timer is real unless faked). */
let current: Bus | null = null;

/** The bus keeps its state on `globalThis` (to survive HMR): each test starts from nothing. */
async function freshBus() {
  current?.disposeTerminalOutputBus();
  delete (globalThis as Record<string, unknown>)['__portal_terminal_output_bus__'];
  vi.resetModules();
  listen.mockReset();
  listen.mockImplementation(async (_event: string, handler: TauriDelivery) => {
    deliver = handler;
    return () => {};
  });
  current = await import('./terminalOutputBus');
  return current;
}

function chunk(processId: string, content: string, type = 'stdout'): TerminalOutput {
  return { process_id: processId, content, output_type: type, timestamp: 't' };
}

/** The Rust reader thread emitting output. */
function emit(output: TerminalOutput) {
  deliver({ payload: output });
}

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  // Before the clock is restored, so a faked sweep timer is cleared by the fake clearTimeout.
  current?.disposeTerminalOutputBus();
  current = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * QA-309. A shell's first output (on Windows: ConPTY's cursor query, which must be
 * answered before the shell runs) is emitted as soon as the process exists. Callers
 * subscribe only after `create` returns, so that output arrives before any handler.
 */
describe('output emitted before anyone subscribes', () => {
  it('reaches the first subscriber, in the order it was emitted, ahead of live output', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();

    emit(chunk('p1', '\x1b[6n'));
    emit(chunk('p1', 'prompt> '));

    const seen: string[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => seen.push(o.content));
    emit(chunk('p1', 'live'));

    expect(seen).toEqual(['\x1b[6n', 'prompt> ', 'live']);
  });

  it('holds each process apart and replays to its own subscriber only', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    emit(chunk('a', 'for a'));
    emit(chunk('b', 'for b'));

    const a: string[] = [];
    const b: string[] = [];
    await bus.subscribeTerminalOutput('b', (o) => b.push(o.content));
    await bus.subscribeTerminalOutput('a', (o) => a.push(o.content));

    expect(a).toEqual(['for a']);
    expect(b).toEqual(['for b']);
  });

  it('replays an exit that came before the subscriber, so a quick command still completes', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    emit(chunk('p1', 'done\r\n'));
    emit(chunk('p1', '\nProcess exited with code: 0\n', 'exit'));

    const seen: [string, string][] = [];
    await bus.subscribeTerminalOutput('p1', (o) => seen.push([o.output_type, o.content]));

    expect(seen.map(([type]) => type)).toEqual(['stdout', 'exit']);
  });

  it('reads a camelCase payload as the live path does', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    deliver({ payload: { processId: 'p1', content: 'x', outputType: 'stdout' } });

    const seen: TerminalOutput[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => seen.push(o));

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ process_id: 'p1', output_type: 'stdout', content: 'x' });
  });

  it('is nothing to replay for a process that sent nothing', async () => {
    const bus = await freshBus();
    const handler = vi.fn();
    await bus.subscribeTerminalOutput('quiet', handler);
    expect(handler).not.toHaveBeenCalled();
  });

  it('ignores an event that names no process', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    deliver({ payload: { content: 'orphan' } });

    const handler = vi.fn();
    await bus.subscribeTerminalOutput('', handler);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('two subscribers to one process', () => {
  it('replays to the first only; both get live output', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    emit(chunk('p1', 'early'));

    const first: string[] = [];
    const second: string[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => first.push(o.content));
    await bus.subscribeTerminalOutput('p1', (o) => second.push(o.content));
    emit(chunk('p1', 'live'));

    expect(first).toEqual(['early', 'live']);
    expect(second).toEqual(['live']);
  });

  it('keeps one throwing handler from stopping the others on live output', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await bus.subscribeTerminalOutput('p1', () => {
      throw new Error('boom');
    });
    const seen: string[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => seen.push(o.content));

    emit(chunk('p1', 'one'));
    emit(chunk('p1', 'two'));

    expect(seen).toEqual(['one', 'two']);
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it('survives a replay handler that throws, handing over the rest', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    emit(chunk('p1', 'one'));
    emit(chunk('p1', 'two'));

    const seen: string[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => {
      seen.push(o.content);
      if (o.content === 'one') throw new Error('boom');
    });

    expect(seen).toEqual(['one', 'two']);
  });
});

describe('what the bus keeps for a process nobody subscribes to', () => {
  it('holds at most the cap per process, keeping the start of the stream and the exit', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { maxCharsPerProcess } = bus.EARLY_OUTPUT_LIMITS;

    emit(chunk('p1', 'head'));
    emit(chunk('p1', 'x'.repeat(maxCharsPerProcess))); // would pass the cap
    emit(chunk('p1', 'y'.repeat(10))); // after the cap was hit
    emit(chunk('p1', 'exited', 'exit'));

    const seen: string[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => seen.push(o.content));

    expect(seen).toEqual(['head', 'exited']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('holds at most maxProcesses processes, dropping the oldest', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    const { maxProcesses } = bus.EARLY_OUTPUT_LIMITS;
    for (let i = 0; i < maxProcesses + 2; i++) emit(chunk(`p${i}`, `out ${i}`));

    const replayed: string[] = [];
    for (let i = 0; i < maxProcesses + 2; i++) {
      await bus.subscribeTerminalOutput(`p${i}`, (o) => replayed.push(o.content));
    }

    expect(replayed).toHaveLength(maxProcesses);
    expect(replayed[0]).toBe('out 2');
    expect(replayed.at(-1)).toBe(`out ${maxProcesses + 1}`);
  });

  it('lets go of output nobody came for once the TTL passes, with no further event needed', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    vi.useFakeTimers();
    emit(chunk('p1', 'nobody wants this'));
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(bus.EARLY_OUTPUT_LIMITS.ttlMs + 10);
    expect(vi.getTimerCount()).toBe(0);

    const handler = vi.fn();
    await bus.subscribeTerminalOutput('p1', handler);
    expect(handler).not.toHaveBeenCalled();
  });

  it('counts the TTL from the first chunk, so a chatty process is not kept alive by its output', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    vi.useFakeTimers();
    const { ttlMs } = bus.EARLY_OUTPUT_LIMITS;

    emit(chunk('chatty', 'first'));
    vi.advanceTimersByTime(ttlMs - 1000);
    emit(chunk('chatty', 'still talking'));
    vi.advanceTimersByTime(2000);
    emit(chunk('chatty', 'after the ttl'));

    const seen: string[] = [];
    await bus.subscribeTerminalOutput('chatty', (o) => seen.push(o.content));
    // The first chunks expired; what arrived after is a new hold.
    expect(seen).toEqual(['after the ttl']);
  });

  it('keeps output that is still inside the TTL', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    vi.useFakeTimers();
    emit(chunk('p1', 'fresh'));
    vi.advanceTimersByTime(bus.EARLY_OUTPUT_LIMITS.ttlMs - 1000);

    const seen: string[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => seen.push(o.content));
    expect(seen).toEqual(['fresh']);
  });
});

describe('a process that was subscribed and then released', () => {
  it('is not held again: its last events and its exit are dropped', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    const release = await bus.subscribeTerminalOutput('p1', () => {});
    release();

    emit(chunk('p1', 'trailing output after the tab closed'));
    emit(chunk('p1', 'exit marker', 'exit'));

    const handler = vi.fn();
    await bus.subscribeTerminalOutput('p1', handler);
    expect(handler).not.toHaveBeenCalled();
  });

  it('can be subscribed again, and is live from then on', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    const release = await bus.subscribeTerminalOutput('p1', () => {});
    release();

    const seen: string[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => seen.push(o.content));
    emit(chunk('p1', 'live again'));
    expect(seen).toEqual(['live again']);
  });

  it('stays subscribed while another handler of the process remains', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    const releaseFirst = await bus.subscribeTerminalOutput('p1', () => {});
    const seen: string[] = [];
    await bus.subscribeTerminalOutput('p1', (o) => seen.push(o.content));
    releaseFirst();

    emit(chunk('p1', 'still delivered'));
    expect(seen).toEqual(['still delivered']);
  });

  it('is remembered for a bounded number of processes only', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    const { maxReleased } = bus.EARLY_OUTPUT_LIMITS;
    for (let i = 0; i < maxReleased + 1; i++) {
      (await bus.subscribeTerminalOutput(`r${i}`, () => {}))();
    }

    // r0 fell out of the memory: its late output is held like any unknown process's.
    emit(chunk('r0', 'held again'));
    // r1 did not.
    emit(chunk('r1', 'dropped'));

    const r0: string[] = [];
    const r1: string[] = [];
    await bus.subscribeTerminalOutput('r0', (o) => r0.push(o.content));
    await bus.subscribeTerminalOutput('r1', (o) => r1.push(o.content));
    expect(r0).toEqual(['held again']);
    expect(r1).toEqual([]);
  });
});

describe('the Tauri listener', () => {
  it('is registered once however many callers ask at the same time', async () => {
    const bus = await freshBus();
    await Promise.all([
      bus.ensureTerminalOutputListener(),
      bus.subscribeTerminalOutput('a', () => {}),
      bus.subscribeTerminalOutput('b', () => {}),
    ]);
    expect(listen).toHaveBeenCalledTimes(1);
    expect(listen).toHaveBeenCalledWith('terminal-output', expect.any(Function));
  });

  it('is registered by the time ensureTerminalOutputListener resolves', async () => {
    const bus = await freshBus();
    let registered = false;
    let reached!: () => void;
    const listenCalled = new Promise<void>((resolve) => (reached = resolve));
    let finish!: () => void;
    const registration = new Promise<void>((resolve) => (finish = resolve));
    listen.mockImplementation(async (_event: string, handler: TauriDelivery) => {
      reached();
      await registration;
      deliver = handler;
      registered = true;
      return () => {};
    });

    let resolved = false;
    const ready = bus.ensureTerminalOutputListener().then(() => (resolved = true));
    await listenCalled;
    // The IPC call is out and has not come back: the caller is still waiting.
    expect(resolved).toBe(false);

    finish();
    await ready;
    expect(registered).toBe(true);
  });

  it('is tried again after a failed registration instead of failing every caller for good', async () => {
    const bus = await freshBus();
    listen.mockRejectedValueOnce(new Error('ipc not ready'));

    await expect(bus.ensureTerminalOutputListener()).rejects.toThrow('ipc not ready');
    await expect(bus.ensureTerminalOutputListener()).resolves.toBeUndefined();
    expect(listen).toHaveBeenCalledTimes(2);
  });

  it('drops held output and subscribers when the bus is disposed', async () => {
    const bus = await freshBus();
    await bus.ensureTerminalOutputListener();
    emit(chunk('p1', 'held'));

    bus.disposeTerminalOutputBus();

    const handler = vi.fn();
    await bus.subscribeTerminalOutput('p1', handler);
    expect(handler).not.toHaveBeenCalled();
  });
});
