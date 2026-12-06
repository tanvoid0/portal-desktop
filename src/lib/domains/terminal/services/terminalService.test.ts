import { beforeEach, describe, expect, it, vi } from 'vitest';

const { request, collectCommandPattern, listen } = vi.hoisted(() => ({
  request: vi.fn(),
  collectCommandPattern: vi.fn(),
  listen: vi.fn(),
}));

vi.mock('@tauri-apps/api/event', () => ({ listen }));
vi.mock('$lib/utils/invokeClient', () => ({ invokeClient: { request } }));
vi.mock('$lib/utils/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('$lib/domains/shared/services/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock('$lib/domains/learning', () => ({
  patternCollector: { collectCommandPattern, noteTyped: vi.fn() },
}));
vi.mock('./terminalOutputBus', () => ({
  subscribeTerminalOutput: vi.fn(),
  ensureTerminalOutputListener: vi.fn(),
}));

/** The real one: the tests below run on fake timers, but module loading is real async work. */
const realSetTimeout = globalThis.setTimeout;

/** The service and the store keep their state in module variables: each test gets fresh ones. */
async function fresh() {
  vi.resetModules();
  const { TerminalService } = await import('./terminalService');
  const { commandHistoryStore } = await import('../stores/commandHistoryStore');
  const { commandBlockStore } = await import('../stores/commandBlockStore');
  return { TerminalService, store: commandHistoryStore, blocks: commandBlockStore };
}

beforeEach(() => {
  vi.useFakeTimers();
  request.mockReset();
  request.mockResolvedValue([]);
  collectCommandPattern.mockReset();
  collectCommandPattern.mockResolvedValue(undefined);
});

/** What TerminalSession does when a command is submitted from the command bar. */
function submit(
  { TerminalService, store }: Awaited<ReturnType<typeof fresh>>,
  command: string,
  tabId = 't1'
) {
  TerminalService.startCommandTracking(command, tabId);
  return store.addEntry(tabId, { command, output: '', duration: 0, running: true });
}

describe('a command the shell reported ended, then the process exits', () => {
  it('is in history once, not again at exit', async () => {
    const env = await fresh();
    submit(env, 'echo hi');

    env.TerminalService.recordCompletedCommand('t1', {
      command: 'echo hi',
      output: 'hi',
      exitCode: 0,
      duration: 4,
    });
    await env.TerminalService.completeCurrentCommand(0, 't1');

    const entries = env.store.getTabHistory('t1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ command: 'echo hi', exitCode: 0, duration: 4 });
  });

  it('is learned from when the shell reports it, and not again at exit', async () => {
    const env = await fresh();
    submit(env, 'echo hi');
    env.TerminalService.recordCompletedCommand('t1', {
      command: 'echo hi',
      output: '',
      exitCode: 0,
    });
    // QA-305: while the shell is still running, nothing waits for it to exit.
    expect(collectCommandPattern).toHaveBeenCalledWith('echo hi', true, undefined);

    await env.TerminalService.completeCurrentCommand(0, 't1');

    expect(collectCommandPattern).toHaveBeenCalledTimes(1);
  });

  it('learns every command the shell reports, with its own outcome', async () => {
    const env = await fresh();
    submit(env, 'echo one');
    env.TerminalService.recordCompletedCommand('t1', {
      command: 'echo one',
      output: '',
      exitCode: 0,
    });
    submit(env, 'false');
    env.TerminalService.recordCompletedCommand('t1', {
      command: 'false',
      output: '',
      exitCode: 1,
    });

    expect(collectCommandPattern.mock.calls).toEqual([
      ['echo one', true, undefined],
      ['false', false, undefined],
    ]);
  });

  it('is not listed twice when the shell worded the command differently', async () => {
    const env = await fresh();
    submit(env, 'ls | grep x');

    env.TerminalService.recordCompletedCommand('t1', {
      command: 'grep x',
      output: 'x.txt',
      exitCode: 0,
    });
    await env.TerminalService.completeCurrentCommand(0, 't1');

    const entries = env.store.getTabHistory('t1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ command: 'ls | grep x', exitCode: 0, running: false });
  });
});

describe('a command the shell never reported ended', () => {
  it('is recorded at exit, completing the entry added at submit', async () => {
    const env = await fresh();
    submit(env, 'exit');

    await env.TerminalService.completeCurrentCommand(0, 't1');

    const entries = env.store.getTabHistory('t1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ command: 'exit', exitCode: 0, running: false });
    expect(collectCommandPattern).toHaveBeenCalledTimes(1);
  });

  it('does not take the place of an unrelated command that is still waiting', async () => {
    const env = await fresh();
    const waiting = submit(env, 'dir');
    // The user typed `exit` straight into the terminal: it is not the command waiting above.
    env.TerminalService.startCommandTracking('exit', 't1');

    await env.TerminalService.completeCurrentCommand(0, 't1');

    expect(env.store.getTabHistory('t1')).toHaveLength(2);
    expect(env.store.getEntry('t1', waiting)?.running).toBe(true);
  });

  it('records nothing in history when the exit names no tab', async () => {
    const env = await fresh();
    submit(env, 'a', 't1');
    await env.TerminalService.completeCurrentCommand(0);

    expect(env.store.getTabHistory('t1')[0].running).toBe(true);
  });
});

describe('the next command after a reported one', () => {
  it('is recorded at exit even though the previous one was reported', async () => {
    const env = await fresh();
    submit(env, 'echo one');
    env.TerminalService.recordCompletedCommand('t1', {
      command: 'echo one',
      output: '',
      exitCode: 0,
    });
    submit(env, 'exit');

    await env.TerminalService.completeCurrentCommand(0, 't1');

    expect(env.store.getTabHistory('t1').map((e) => e.command)).toEqual(['exit', 'echo one']);
    expect(env.store.getTabHistory('t1').every((e) => e.running === false)).toBe(true);
  });

  it('keeps a command typed ahead from being marked reported by the one before it', async () => {
    const env = await fresh();
    submit(env, 'sleep 5');
    submit(env, 'exit');

    // The shell reports `sleep 5` finishing while `exit` is the tracked command.
    env.TerminalService.recordCompletedCommand('t1', {
      command: 'sleep 5',
      output: '',
      exitCode: 0,
    });
    await env.TerminalService.completeCurrentCommand(0, 't1');

    const entries = env.store.getTabHistory('t1');
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => [e.command, e.running])).toEqual([
      ['exit', false],
      ['sleep 5', false],
    ]);
    expect(collectCommandPattern.mock.calls.map((c) => c[0])).toEqual(['sleep 5', 'exit']);
  });
});

/**
 * QA-304, reopened: BlocksView, TerminalWorkspace and CommandBlocksPanel each started the shell
 * listener at mount, so one report was handled three times and one command became three rows.
 * This runs the real path: block store -> what TerminalSession subscribes -> history.
 */
describe('a command whose shell report is handled more than once', () => {
  type Handler = (event: { payload: unknown }) => void;
  const registered: Handler[] = [];

  beforeEach(() => {
    registered.length = 0;
    listen.mockReset();
  });

  /**
   * `starts` callers each start the shell listener while the one before is still registering,
   * as BlocksView, TerminalWorkspace and CommandBlocksPanel do at mount. (Not one `Promise.all`:
   * Vitest hands the real Tauri module, not the mock, to all but the first of several
   * simultaneous dynamic imports.)
   */
  async function wired(starts: number) {
    const env = await fresh();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    listen.mockImplementation(async (name: string, handler: Handler) => {
      await gate;
      if (name === 'shell-integration-event-v2') registered.push(handler);
      return () => {};
    });
    const calls: Promise<void>[] = [];
    for (let i = 0; i < starts; i++) {
      calls.push(env.blocks.startShellIntegrationListener());
      await new Promise<void>((resolve) => realSetTimeout(resolve, 0));
    }
    release();
    await Promise.all(calls);
    env.blocks.registerProcessTab('p1', 't1');
    // TerminalSession's subscription.
    env.blocks.onCommandCompleted((done) => {
      if (done.tabId === 't1') env.TerminalService.recordCompletedCommand('t1', done);
    });
    /** The shell reports `id` ended; Tauri hands that to every registered listener. */
    const report = (id: string, command: string) => {
      const payload = {
        process_id: 'p1',
        event: { CommandCompleted: { id, command, output: 'out', exit_code: 0, duration: 4 } },
      };
      for (const handler of [...registered]) handler({ payload });
    };
    return { ...env, report };
  }

  it('is one completed row when three components start the listener, as the issue ran', async () => {
    const env = await wired(3);
    submit(env, 'echo hi');

    env.report('cmd_1', 'echo hi');
    await env.TerminalService.completeCurrentCommand(0, 't1');

    expect(registered).toHaveLength(1);
    const entries = env.store.getTabHistory('t1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ command: 'echo hi', exitCode: 0, running: false });
  });

  it('is one completed row even when the same report is delivered three times', async () => {
    const env = await wired(1);
    submit(env, 'echo hi');

    env.report('cmd_1', 'echo hi');
    env.report('cmd_1', 'echo hi');
    env.report('cmd_1', 'echo hi');
    await env.TerminalService.completeCurrentCommand(0, 't1');

    const entries = env.store.getTabHistory('t1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ command: 'echo hi', exitCode: 0, running: false });
  });

  it('is learned from once per command, and each command has its own row', async () => {
    const env = await wired(3);

    submit(env, 'echo one');
    env.report('cmd_1', 'echo one');
    env.report('cmd_1', 'echo one');
    await env.TerminalService.completeCurrentCommand(0, 't1');
    expect(collectCommandPattern).toHaveBeenCalledTimes(1);

    submit(env, 'echo two');
    env.report('cmd_2', 'echo two');
    env.report('cmd_2', 'echo two');
    await env.TerminalService.completeCurrentCommand(0, 't1');

    expect(collectCommandPattern).toHaveBeenCalledTimes(2);
    expect(collectCommandPattern).toHaveBeenNthCalledWith(1, 'echo one', true, undefined);
    expect(collectCommandPattern).toHaveBeenNthCalledWith(2, 'echo two', true, undefined);
    expect(env.store.getTabHistory('t1').map((e) => [e.command, e.running])).toEqual([
      ['echo two', false],
      ['echo one', false],
    ]);
  });
});

/**
 * QA-309: Tauri does not queue an event for a listener that is not registered yet, and a
 * Windows shell's first output is a cursor query it waits on. The listener has to exist
 * before the shell does.
 */
describe('creating a process', () => {
  it('has the output listener registered before it asks the backend to spawn', async () => {
    const { TerminalService } = await fresh();
    const bus = await import('./terminalOutputBus');
    const order: string[] = [];
    vi.mocked(bus.ensureTerminalOutputListener).mockImplementation(async () => {
      await Promise.resolve();
      order.push('listener registered');
    });
    request.mockImplementation(async (command: string) => {
      if (command === 'create_terminal_process') {
        order.push('shell spawned');
        return { id: 'p1' };
      }
      return [];
    });

    const process = await TerminalService.createProcess('t1', { shell: 'bash' });

    expect(process).toEqual({ id: 'p1' });
    expect(order).toEqual(['listener registered', 'shell spawned']);
  });

  it('starts no shell when the listener cannot be registered, and says why', async () => {
    const { TerminalService } = await fresh();
    const bus = await import('./terminalOutputBus');
    vi.mocked(bus.ensureTerminalOutputListener).mockRejectedValue(new Error('listen failed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(TerminalService.createProcess('t1', { shell: 'bash' })).rejects.toThrow(
      'listen failed'
    );

    expect(request).not.toHaveBeenCalledWith('create_terminal_process', expect.anything());
    expect(logged).toHaveBeenCalled();
  });
});
