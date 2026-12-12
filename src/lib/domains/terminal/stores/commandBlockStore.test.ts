import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listen } = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  listen,
}));

import {
  appendCapped,
  MAX_BLOCK_OUTPUT,
  MAX_SEEN_COMPLETIONS,
  TRUNCATION_NOTICE,
} from './commandBlockStore';

describe('appendCapped', () => {
  it('concatenates normally below the cap', () => {
    expect(appendCapped('foo', 'bar')).toBe('foobar');
  });

  it('keeps output bounded once the cap is exceeded', () => {
    const line = 'x'.repeat(99) + '\n';
    let output = '';
    for (let i = 0; i < 5000; i++) {
      output = appendCapped(output, line);
    }
    expect(output.length).toBeLessThanOrEqual(MAX_BLOCK_OUTPUT + TRUNCATION_NOTICE.length);
  });

  it('keeps the tail, not the head', () => {
    const output = appendCapped('old'.repeat(MAX_BLOCK_OUTPUT), 'NEWEST\n');
    expect(output.endsWith('NEWEST\n')).toBe(true);
  });

  it('emits exactly one truncation notice across repeated appends', () => {
    let output = '';
    for (let i = 0; i < 200; i++) {
      output = appendCapped(output, 'y'.repeat(2000) + '\n');
    }
    expect(output.split(TRUNCATION_NOTICE)).toHaveLength(2);
  });

  it('cuts at a line boundary so partial lines are not shown', () => {
    const body = Array.from({ length: 4000 }, (_, i) => `line-${i}`).join('\n');
    const output = appendCapped(body.repeat(10), 'tail\n');
    const firstRealLine = output.slice(TRUNCATION_NOTICE.length).split('\n')[0];
    expect(firstRealLine).toMatch(/^line-\d+$/);
  });

  it('still bounds a single line with no newline to cut on', () => {
    const output = appendCapped('z'.repeat(MAX_BLOCK_OUTPUT * 2), 'end');
    expect(output.length).toBeLessThanOrEqual(MAX_BLOCK_OUTPUT + TRUNCATION_NOTICE.length);
    expect(output.endsWith('end')).toBe(true);
  });
});

describe('onCommandCompleted', () => {
  type Handler = (event: { payload: unknown }) => void;
  const block = {
    id: 'cmd_1',
    command: 'echo hi',
    output: 'hi\n',
    exit_code: 0,
    duration: 12,
    working_directory: 'C:\work',
    start_time: '2026-12-05T10:00:00Z',
  };

  /** A fresh store with its two Tauri event handlers captured, as the backend would call them. */
  async function started() {
    vi.resetModules();
    const { commandBlockStore } = await import('./commandBlockStore');
    await commandBlockStore.startShellIntegrationListener();
    commandBlockStore.registerProcessTab('p1', 'tab-1');
    return {
      store: commandBlockStore,
      // The bare event, as the backend emits it first: no process.
      bare: (payload: unknown) => handlers['shell-integration-event']({ payload }),
      // The same event wrapped with its process.
      wrapped: (payload: unknown) =>
        handlers['shell-integration-event-v2']({ payload: { process_id: 'p1', event: payload } }),
    };
  }
  const handlers: Record<string, Handler> = {};

  beforeEach(() => {
    for (const key of Object.keys(handlers)) delete handlers[key];
    listen.mockReset();
    listen.mockImplementation(async (name: string, handler: Handler) => {
      handlers[name] = handler;
      return () => {};
    });
  });

  it('reports a command once, from the event that names its process, with the tab', async () => {
    const { store, bare, wrapped } = await started();
    const done = vi.fn();
    store.onCommandCompleted(done);

    // The backend emits every event twice; only the wrapped one belongs to a tab.
    bare({ CommandCompleted: block });
    expect(done).not.toHaveBeenCalled();
    wrapped({ CommandCompleted: block });

    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith({
      tabId: 'tab-1',
      processId: 'p1',
      command: 'echo hi',
      output: 'hi\n',
      exitCode: 0,
      duration: 12,
    });
  });

  it('is not told about a command that has only started', async () => {
    const { store, wrapped } = await started();
    const done = vi.fn();
    store.onCommandCompleted(done);

    wrapped({ CommandStarted: { ...block, output: '' } });

    expect(done).not.toHaveBeenCalled();
    expect(store.getBlocksForTab('tab-1')).toHaveLength(1);
  });

  it('stops telling a listener that unsubscribed', async () => {
    const { store, wrapped } = await started();
    const done = vi.fn();
    const stop = store.onCommandCompleted(done);
    stop();

    wrapped({ CommandCompleted: block });

    expect(done).not.toHaveBeenCalled();
  });

  it('keeps the block and the other listeners when one listener throws, and says so', async () => {
    const { store, wrapped } = await started();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const second = vi.fn();
    store.onCommandCompleted(() => {
      throw new Error('listener broke');
    });
    store.onCommandCompleted(second);

    wrapped({ CommandCompleted: block });

    expect(second).toHaveBeenCalledTimes(1);
    expect(store.getBlocksForTab('tab-1')[0]).toMatchObject({ status: 'completed' });
    expect(error).toHaveBeenCalledWith('Command completion listener failed', expect.any(Error));
    error.mockRestore();
  });

  it('reports a command once however many times its report arrives', async () => {
    const { store, wrapped } = await started();
    const done = vi.fn();
    store.onCommandCompleted(done);

    // What three stacked registrations did: the same report, handled three times.
    wrapped({ CommandCompleted: block });
    wrapped({ CommandCompleted: block });
    wrapped({ CommandCompleted: block });

    expect(done).toHaveBeenCalledTimes(1);
    expect(store.getBlocksForTab('tab-1')).toHaveLength(1);
  });

  it('keeps the first report of a command, not a later repeat of it', async () => {
    const { store, wrapped } = await started();
    const done = vi.fn();
    store.onCommandCompleted(done);

    wrapped({ CommandCompleted: block });
    wrapped({ CommandCompleted: { ...block, output: 'late repeat\n', exit_code: 1 } });

    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ output: 'hi\n', exitCode: 0 }));
  });

  it('still reports the next command, and the same id from another process', async () => {
    const { store, wrapped } = await started();
    const done = vi.fn();
    store.onCommandCompleted(done);

    wrapped({ CommandCompleted: block });
    wrapped({ CommandCompleted: { ...block, id: 'cmd_2', command: 'ls' } });
    handlers['shell-integration-event-v2']({
      payload: { process_id: 'p2', event: { CommandCompleted: block } },
    });

    expect(done).toHaveBeenCalledTimes(3);
    expect(done.mock.calls.map(([d]) => `${d.processId}:${d.command}`)).toEqual([
      'p1:echo hi',
      'p1:ls',
      'p2:echo hi',
    ]);
  });

  it('remembers a bounded number of commands, dropping the oldest first', async () => {
    const { store, wrapped } = await started();
    const done = vi.fn();
    store.onCommandCompleted(done);

    for (let i = 1; i <= MAX_SEEN_COMPLETIONS + 1; i++) {
      wrapped({ CommandCompleted: { ...block, id: `cmd_${i}` } });
    }
    expect(done).toHaveBeenCalledTimes(MAX_SEEN_COMPLETIONS + 1);

    // The newest is still remembered; the oldest has been forgotten.
    wrapped({ CommandCompleted: { ...block, id: `cmd_${MAX_SEEN_COMPLETIONS + 1}` } });
    expect(done).toHaveBeenCalledTimes(MAX_SEEN_COMPLETIONS + 1);
    wrapped({ CommandCompleted: { ...block, id: 'cmd_1' } });
    expect(done).toHaveBeenCalledTimes(MAX_SEEN_COMPLETIONS + 2);
  });
});

describe('startShellIntegrationListener', () => {
  type Handler = (event: { payload: unknown }) => void;
  const unlisten = vi.fn();
  const registered: Record<string, Handler[]> = {};

  async function fresh() {
    vi.resetModules();
    return (await import('./commandBlockStore')).commandBlockStore;
  }
  type Store = Awaited<ReturnType<typeof fresh>>;

  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  /** Makes `listen` wait for the returned `release()`, so a registration stays in flight. */
  function holdListen(): () => void {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    listen.mockImplementation(async (name: string, handler: Handler) => {
      await gate;
      (registered[name] ??= []).push(handler);
      return unlisten;
    });
    return release;
  }

  /**
   * What BlocksView, TerminalWorkspace and CommandBlocksPanel do: each starts the listener at
   * mount, while the one before is still registering. (Not one `Promise.all`: Vitest hands the
   * real Tauri module, not the mock, to all but the first of several simultaneous dynamic imports.)
   */
  async function mountThree(store: Store) {
    const release = holdListen();
    const calls: Promise<void>[] = [];
    for (let i = 0; i < 3; i++) {
      calls.push(store.startShellIntegrationListener());
      await tick();
    }
    release();
    await Promise.all(calls);
  }

  beforeEach(() => {
    for (const key of Object.keys(registered)) delete registered[key];
    unlisten.mockReset();
    listen.mockReset();
    listen.mockImplementation(async (name: string, handler: Handler) => {
      (registered[name] ??= []).push(handler);
      return unlisten;
    });
  });

  it('registers once when callers start it while a registration is under way', async () => {
    const store = await fresh();

    await mountThree(store);

    expect(listen).toHaveBeenCalledTimes(2);
    expect(registered['shell-integration-event-v2']).toHaveLength(1);
    expect(registered['shell-integration-event']).toHaveLength(1);
  });

  it('has a later caller wait for the registration in flight, and adds nothing after it', async () => {
    const store = await fresh();
    const release = holdListen();

    const first = store.startShellIntegrationListener();
    await tick();
    const second = store.startShellIntegrationListener();
    await tick();
    release();
    await second;
    // Done when the second caller is told so, not before the listeners exist.
    expect(registered['shell-integration-event']).toHaveLength(1);
    await first;

    await store.startShellIntegrationListener();
    expect(listen).toHaveBeenCalledTimes(2);
  });

  it('turns one shell report into one completed command, whoever started the listener', async () => {
    const store = await fresh();
    await mountThree(store);
    store.registerProcessTab('p1', 'tab-1');
    const done = vi.fn();
    store.onCommandCompleted(done);

    // Tauri hands the event to every listener registered for it.
    const payload = {
      process_id: 'p1',
      event: {
        CommandCompleted: { id: 'cmd_1', command: 'echo hi', output: 'hi\n', exit_code: 0 },
      },
    };
    for (const handler of registered['shell-integration-event-v2']) handler({ payload });

    expect(done).toHaveBeenCalledTimes(1);
  });

  it('drops a half-made registration and lets a later call try again', async () => {
    const store = await fresh();
    listen.mockImplementationOnce(async (name: string, handler: Handler) => {
      (registered[name] ??= []).push(handler);
      return unlisten;
    });
    listen.mockImplementationOnce(async () => {
      throw new Error('not in tauri');
    });

    await store.startShellIntegrationListener();
    expect(unlisten).toHaveBeenCalledTimes(1);

    await store.startShellIntegrationListener();
    expect(listen).toHaveBeenCalledTimes(4);
    await store.startShellIntegrationListener();
    expect(listen).toHaveBeenCalledTimes(4);
  });

  it('reset() tears the listeners down, and a start that was still pending as well', async () => {
    const store = await fresh();
    await store.startShellIntegrationListener();
    store.reset();
    expect(unlisten).toHaveBeenCalledTimes(2);

    const release = holdListen();
    const pending = store.startShellIntegrationListener();
    store.reset();
    release();
    await pending;
    expect(unlisten).toHaveBeenCalledTimes(4);

    // And the store can be started again afterwards.
    listen.mockClear();
    await store.startShellIntegrationListener();
    expect(listen).toHaveBeenCalledTimes(2);
  });
});

/** QA-337. A process that ended will not report the commands it was still running. */
describe('endProcess', () => {
  async function fresh() {
    vi.resetModules();
    return (await import('./commandBlockStore')).commandBlockStore;
  }
  const running = (processId: string | undefined, command = 'sleep 6') => ({
    command,
    output: '',
    source: 'pty' as const,
    status: 'running' as const,
    processId,
  });

  it('stops the blocks the process was running from spinning, as failed when no code is known', async () => {
    const store = await fresh();
    store.addBlock('t1', running('p1'));

    store.endProcess('p1');

    expect(store.getBlocksForTab('t1')[0]).toMatchObject({ status: 'failed' });
    expect(store.getBlocksForTab('t1')[0].exitCode).toBeUndefined();
  });

  it('takes the shell exit code when there is one', async () => {
    const store = await fresh();
    store.addBlock('t1', running('p1', 'exit'));
    store.addBlock('t2', running('p2', 'exit'));

    store.endProcess('p1', 0);
    store.endProcess('p2', 3);

    expect(store.getBlocksForTab('t1')[0]).toMatchObject({ status: 'completed', exitCode: 0 });
    expect(store.getBlocksForTab('t2')[0]).toMatchObject({ status: 'failed', exitCode: 3 });
  });

  it('leaves other processes, finished blocks and AI blocks alone, and tells nobody when nothing changed', async () => {
    const store = await fresh();
    store.addBlock('t1', running('p2'));
    store.addBlock('t1', { ...running('p1', 'done'), status: 'completed', exitCode: 0 });
    store.addBlock('t1', { ...running(undefined, '/ai why'), source: 'ai' });
    const seen = vi.fn();
    store.subscribeToBlocks('t1', seen);
    seen.mockClear();

    store.endProcess('p1');

    expect(seen).not.toHaveBeenCalled();
    expect(store.getBlocksForTab('t1').map((b) => [b.command, b.status])).toEqual([
      ['/ai why', 'running'],
      ['done', 'completed'],
      ['sleep 6', 'running'],
    ]);
  });
});
