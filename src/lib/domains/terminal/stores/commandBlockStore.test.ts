import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listen } = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen }));

import { appendCapped, MAX_BLOCK_OUTPUT, TRUNCATION_NOTICE } from './commandBlockStore';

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
});
