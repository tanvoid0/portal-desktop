import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalOutput } from '../types';

const { request, collectCommandPattern, listen } = vi.hoisted(() => ({
  request: vi.fn(),
  collectCommandPattern: vi.fn(),
  listen: vi.fn(),
}));

// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: request,
  listen,
}));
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

/**
 * QA-336. Each key was its own `send_terminal_input` invoke, started without waiting for the one
 * before, and the backend takes every invoke on a task of its own: on a busy machine `echo qa305`
 * reached the shell as `echo qa035`.
 */
describe('input sent to a process', () => {
  type Send = { processId: string; input: string };
  /** How long each key takes to get to the shell, by what it types: a busy machine is uneven. */
  let transit: Record<string, number>;
  let arrived: string[];

  beforeEach(() => {
    transit = {};
    arrived = [];
    request.mockImplementation(async (command: string, config?: Send) => {
      if (command !== 'send_terminal_input' || !config) return [];
      const { processId, input } = config;
      if (input === 'bad') throw new Error('write failed');
      await new Promise<void>((resolve) => setTimeout(resolve, transit[input] ?? 0));
      arrived.push(`${processId}:${input}`);
    });
  });

  it('reaches the shell in the order it was typed, however long each key takes', async () => {
    const { TerminalService } = await fresh();
    transit = { '0': 30, '3': 0, '5': 10 };

    const sent = ['0', '3', '5'].map((key) => TerminalService.sendInput('p1', key));
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all(sent);

    expect(arrived).toEqual(['p1:0', 'p1:3', 'p1:5']);
  });

  it('goes on with the keys after one that failed, and tells each caller its own result', async () => {
    const { TerminalService } = await fresh();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    const settled = Promise.allSettled(
      ['a', 'bad', 'c'].map((key) => TerminalService.sendInput('p1', key))
    );
    await vi.advanceTimersByTimeAsync(10);
    const results = await settled;

    expect(arrived).toEqual(['p1:a', 'p1:c']);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(logged).toHaveBeenCalled();
  });

  it('does not make one process wait for another', async () => {
    const { TerminalService } = await fresh();
    transit = { slow: 100 };

    const sent = [TerminalService.sendInput('p1', 'slow'), TerminalService.sendInput('p2', 'x')];
    await vi.advanceTimersByTimeAsync(10);
    expect(arrived).toEqual(['p2:x']);

    await vi.advanceTimersByTimeAsync(200);
    await Promise.all(sent);
    expect(arrived).toEqual(['p2:x', 'p1:slow']);
  });

  it('sends at once when nothing is in flight', async () => {
    const { TerminalService } = await fresh();

    const first = TerminalService.sendInput('p1', 'a');
    await vi.advanceTimersByTimeAsync(1);
    await first;
    const second = TerminalService.sendInput('p1', 'b');
    await vi.advanceTimersByTimeAsync(1);
    await second;

    expect(arrived).toEqual(['p1:a', 'p1:b']);
  });

  /**
   * NEW-A. One send at a time is one key per round trip, about 48 ms on a machine at 90% CPU:
   * typing faster than that echoed seconds late. Typed keys that wait behind the send on its way
   * go out together as the next one.
   */
  describe('typed keys waiting behind a send on its way', () => {
    type Service = Awaited<ReturnType<typeof fresh>>['TerminalService'];
    /** What xterm's `onData` does with a key. */
    const typed = (service: Service, processId: string, key: string) =>
      service.sendInput(processId, key, undefined, { coalesce: true });

    it('go out as one write, in the order they were typed', async () => {
      const { TerminalService } = await fresh();
      transit = { a: 50 };

      const sent = ['a', 'b', 'c', 'd'].map((key) => typed(TerminalService, 'p1', key));
      await vi.advanceTimersByTimeAsync(10);
      expect(arrived).toEqual([]);
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all(sent);

      expect(arrived).toEqual(['p1:a', 'p1:bcd']);
    });

    it('do not join the write that is already on its way, but start the next one', async () => {
      const { TerminalService } = await fresh();
      transit = { a: 50, bc: 50 };

      const sent = ['a', 'b', 'c'].map((key) => typed(TerminalService, 'p1', key));
      await vi.advanceTimersByTimeAsync(60);
      sent.push(typed(TerminalService, 'p1', 'd'));
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all(sent);

      expect(arrived).toEqual(['p1:a', 'p1:bc', 'p1:d']);
    });

    it('are not glued to a command line or Ctrl+C, which are writes of their own, in order', async () => {
      const { TerminalService } = await fresh();
      transit = { a: 50 };

      const sent = [
        typed(TerminalService, 'p1', 'a'),
        typed(TerminalService, 'p1', 'b'),
        // The command bar and the Stop button do not set `coalesce`.
        TerminalService.sendInput('p1', 'ls\r\n'),
        typed(TerminalService, 'p1', 'c'),
        typed(TerminalService, 'p1', 'd'),
        TerminalService.sendInput('p1', '\x03'),
        typed(TerminalService, 'p1', 'e'),
      ];
      await vi.advanceTimersByTimeAsync(200);
      await Promise.all(sent);

      expect(arrived).toEqual(['p1:a', 'p1:b', 'p1:ls\r\n', 'p1:cd', 'p1:\x03', 'p1:e']);
    });

    it('each get the result of the write that carried them, and the writes after it still go', async () => {
      const { TerminalService } = await fresh();
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      transit = { a: 20 };

      // `b`, `a`, `d` are glued into `bad`, which the mock refuses.
      const settled = Promise.allSettled([
        typed(TerminalService, 'p1', 'a'),
        typed(TerminalService, 'p1', 'b'),
        typed(TerminalService, 'p1', 'a'),
        typed(TerminalService, 'p1', 'd'),
        TerminalService.sendInput('p1', 'e'),
      ]);
      await vi.advanceTimersByTimeAsync(100);
      const results = await settled;

      expect(arrived).toEqual(['p1:a', 'p1:e']);
      expect(results.map((r) => r.status)).toEqual([
        'fulfilled',
        'rejected',
        'rejected',
        'rejected',
        'fulfilled',
      ]);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(3);
      // Every caller's failure is in the app log.
      expect(logged).toHaveBeenCalledTimes(3);
    });

    it('are not glued to what is typed into another process', async () => {
      const { TerminalService } = await fresh();
      transit = { a: 50, x: 10 };

      const sent = [
        typed(TerminalService, 'p1', 'a'),
        typed(TerminalService, 'p1', 'b'),
        typed(TerminalService, 'p2', 'x'),
        typed(TerminalService, 'p2', 'y'),
      ];
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all(sent);

      expect(arrived).toEqual(['p2:x', 'p2:y', 'p1:a', 'p1:b']);
    });

    it('are not held for anything when nothing is on its way', async () => {
      const { TerminalService } = await fresh();

      const first = typed(TerminalService, 'p1', 'a');
      // Sent in the same turn, before any timer or round trip.
      expect(request).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await first;
      const second = typed(TerminalService, 'p1', 'b');
      expect(request).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      await second;

      expect(arrived).toEqual(['p1:a', 'p1:b']);
    });
  });
});

/**
 * QA-337. Leaving the Terminal page tears its sessions down and kills their shells, so a command
 * still running then never reports its end. Its history row and block stayed pending for good,
 * and the next report, from the tab's new shell, completed that row instead of adding a row of
 * its own: the typed command was recorded nowhere and the old one was learned as a success.
 */
describe('a command whose shell went away before it finished', () => {
  /** What TerminalSession does when a command is sent from the command bar. */
  function submitTo(
    { TerminalService, store, blocks }: Awaited<ReturnType<typeof fresh>>,
    command: string,
    processId: string,
    tabId = 't1'
  ) {
    TerminalService.startCommandTracking(command, tabId, processId);
    blocks.addBlock(tabId, { command, output: '', source: 'pty', status: 'running', processId });
    return store.addEntry(tabId, { command, output: '', duration: 0, running: true, processId });
  }

  const away = 'sleep 6; echo qa305-away-page';

  it('is no longer pending once its shell is killed, and is not learned', async () => {
    const env = await fresh();
    const id = submitTo(env, away, 'p1');

    await env.TerminalService.killProcess('p1');

    expect(env.store.getEntry('t1', id)?.running).toBe(false);
    expect(env.store.getEntry('t1', id)?.exitCode).toBeUndefined();
    expect(env.blocks.getLatestBlock('t1')).toMatchObject({ command: away, status: 'failed' });
    expect(collectCommandPattern).not.toHaveBeenCalled();
  });

  it('is marked as ended by its process, not as a result, once its shell is killed', async () => {
    const env = await fresh();
    const id = submitTo(env, away, 'p1');

    await env.TerminalService.killProcess('p1');

    expect(env.store.getEntry('t1', id)).toMatchObject({ running: false, endedBy: 'process-exit' });
  });

  it('is marked as ended by its process when the shell exit gave no code for a typed command', async () => {
    const env = await fresh();
    env.TerminalService.startCommandTracking('exit', 't1', 'p1');

    await env.TerminalService.completeCurrentCommand(undefined, 't1', 'p1');

    expect(env.store.getTabHistory('t1')).toMatchObject([
      { command: 'exit', endedBy: 'process-exit' },
    ]);
    expect(env.store.getTabHistory('t1')[0].running).toBeFalsy();
    expect(env.store.getTabHistory('t1')[0].exitCode).toBeUndefined();
  });

  it('is marked as reported by the shell, not closed, when the shell ended it without a code', async () => {
    const env = await fresh();
    const id = submitTo(env, 'echo hi', 'p1');

    env.TerminalService.recordCompletedCommand('t1', {
      command: 'echo hi',
      output: 'hi',
      duration: 5,
      processId: 'p1',
    });

    expect(env.store.getEntry('t1', id)).toMatchObject({ running: false, endedBy: 'shell-report' });
    expect(env.store.getEntry('t1', id)?.exitCode).toBeUndefined();
  });

  it('is not what the next command typed in the tab is recorded as', async () => {
    const env = await fresh();
    const id = submitTo(env, away, 'p1');
    await env.TerminalService.killProcess('p1');

    // The tab's new shell reports the command typed into its Terminal view.
    env.TerminalService.recordCompletedCommand('t1', {
      command: 'echo qa305-typed-after-lost',
      output: 'qa305-typed-after-lost',
      exitCode: 0,
      duration: 3,
      processId: 'p2',
    });

    const entries = env.store.getTabHistory('t1');
    expect(entries.map((e) => [e.command, e.exitCode])).toEqual([
      ['echo qa305-typed-after-lost', 0],
      [away, undefined],
    ]);
    expect(env.store.getEntry('t1', id)?.running).toBe(false);
    expect(collectCommandPattern.mock.calls).toEqual([
      ['echo qa305-typed-after-lost', true, undefined],
    ]);
  });

  it('is not completed by a report from another shell, even when nothing said its shell ended', async () => {
    const env = await fresh();
    const id = submitTo(env, away, 'p1');

    env.TerminalService.recordCompletedCommand('t1', {
      command: 'echo typed',
      output: 'typed',
      exitCode: 0,
      processId: 'p2',
    });

    expect(env.store.getEntry('t1', id)?.running).toBe(true);
    expect(env.store.getTabHistory('t1').map((e) => e.command)).toEqual(['echo typed', away]);
    expect(collectCommandPattern.mock.calls.map((c) => c[0])).toEqual(['echo typed']);
  });

  it('is still completed by its own shell, worded differently or not', async () => {
    const env = await fresh();
    const id = submitTo(env, 'ls | grep x', 'p1');

    env.TerminalService.recordCompletedCommand('t1', {
      command: 'grep x',
      output: 'x.txt',
      exitCode: 0,
      processId: 'p1',
    });

    expect(env.store.getTabHistory('t1')).toHaveLength(1);
    expect(env.store.getEntry('t1', id)).toMatchObject({ running: false, exitCode: 0 });
  });

  it('does not wipe what another tab is tracking when this shell is killed', async () => {
    const env = await fresh();
    submitTo(env, away, 'p1', 't1');
    const other = submitTo(env, 'npm run build', 'p2', 't2');

    await env.TerminalService.killProcess('p1');
    await env.TerminalService.completeCurrentCommand(0, 't2');

    expect(env.store.getEntry('t2', other)).toMatchObject({ running: false, exitCode: 0 });
    expect(collectCommandPattern.mock.calls.map((c) => c[0])).toEqual(['npm run build']);
  });

  it('is settled when the shell exits, with the shell exit code for a block it left running', async () => {
    const env = await fresh();
    const bus = await import('./terminalOutputBus');
    let emit!: (output: TerminalOutput) => void;
    // An earlier test left the listener registration failing: mocks outlive `resetModules`.
    vi.mocked(bus.ensureTerminalOutputListener).mockResolvedValue(undefined);
    vi.mocked(bus.subscribeTerminalOutput).mockImplementation(async (_id, handler) => {
      emit = handler;
      return () => {};
    });
    request.mockImplementation(async (command: string) => {
      if (command === 'get_terminal_process') return { id: 'p1', tab_id: 't1' };
      if (command === 'get_process_exit_code') return 3;
      return [];
    });
    const pending = submitTo(env, 'sleep 100', 'p1');
    await env.TerminalService.subscribeToOutput('p1', () => {});
    // Typed straight into the terminal: the shell leaves with it.
    env.TerminalService.startCommandTracking('exit 3', 't1', 'p1');

    emit({ process_id: 'p1', output_type: 'exit', content: '', timestamp: 't' });
    await vi.advanceTimersByTimeAsync(1);

    expect(env.store.getEntry('t1', pending)?.running).toBe(false);
    expect(env.blocks.getBlocksForTab('t1')[0]).toMatchObject({ status: 'failed', exitCode: 3 });
    expect(env.store.getTabHistory('t1').map((e) => [e.command, e.exitCode])).toEqual([
      ['exit 3', 3],
      ['sleep 100', undefined],
    ]);
  });

  it('records the output of a typed exit without its echo, the shell markers or the exit banner', async () => {
    // QA-313: the row read `exit \\ Process exited with code: 0`.
    const env = await fresh();
    const bus = await import('./terminalOutputBus');
    let emit!: (output: TerminalOutput) => void;
    vi.mocked(bus.ensureTerminalOutputListener).mockResolvedValue(undefined);
    vi.mocked(bus.subscribeTerminalOutput).mockImplementation(async (_id, handler) => {
      emit = handler;
      return () => {};
    });
    request.mockImplementation(async (command: string) => {
      if (command === 'get_terminal_process') return { id: 'p1', tab_id: 't1' };
      if (command === 'get_process_exit_code') return 0;
      return [];
    });
    await env.TerminalService.subscribeToOutput('p1', () => {});
    env.TerminalService.startCommandTracking('exit', 't1', 'p1');

    emit({
      process_id: 'p1',
      output_type: 'stdout',
      content: 'exit\r\n\x1b]133;B;0\x1b\\\x1b]133;A;C:\\work\x1b\\',
      timestamp: 't',
    });
    emit({
      process_id: 'p1',
      output_type: 'exit',
      content: '\nProcess exited with code: 0\n',
      timestamp: 't',
    });
    await vi.advanceTimersByTimeAsync(1);

    expect(env.store.getTabHistory('t1')[0]).toMatchObject({
      command: 'exit',
      exitCode: 0,
      output: '',
    });
  });

  /**
   * Processes that can report an exit: `exit(id)` is the backend's exit event for one of them,
   * handled as `TerminalService` handles it (its tab and exit code looked up from the backend).
   */
  async function watching(
    { TerminalService }: Awaited<ReturnType<typeof fresh>>,
    processes: Record<string, { tab: string; code: number | null }>
  ) {
    const bus = await import('./terminalOutputBus');
    // An earlier test left the listener registration failing: mocks outlive `resetModules`.
    vi.mocked(bus.ensureTerminalOutputListener).mockResolvedValue(undefined);
    const handlers = new Map<string, (output: TerminalOutput) => void>();
    vi.mocked(bus.subscribeTerminalOutput).mockImplementation(async (id, handler) => {
      handlers.set(id, handler);
      return () => {};
    });
    request.mockImplementation(async (command: string, config?: { processId: string }) => {
      const process = config ? processes[config.processId] : undefined;
      if (command === 'get_terminal_process') {
        return process ? { id: config?.processId, tab_id: process.tab } : null;
      }
      if (command === 'get_process_exit_code') return process?.code ?? null;
      return [];
    });
    for (const id of Object.keys(processes)) await TerminalService.subscribeToOutput(id, () => {});
    return async (id: string) => {
      handlers.get(id)?.({ process_id: id, output_type: 'exit', content: '', timestamp: 't' });
      await vi.advanceTimersByTimeAsync(1);
    };
  }

  it('is not written into another process own history when that process exits', async () => {
    const env = await fresh();
    const exit = await watching(env, {
      script: { tab: 'script-tab', code: 0 },
      shell: { tab: 't1', code: null },
    });
    // The tab's shell has a command typed into it; a script process ends meanwhile.
    env.TerminalService.startCommandTracking('echo typed', 't1', 'shell');

    await exit('script');

    expect(env.store.getTabHistory('script-tab')).toEqual([]);
    expect(collectCommandPattern).not.toHaveBeenCalled();
    // Still tracked for its own shell.
    await env.TerminalService.completeCurrentCommand(0, 't1', 'shell');
    expect(env.store.getTabHistory('t1').map((e) => e.command)).toEqual(['echo typed']);
    expect(collectCommandPattern.mock.calls.map((c) => c[0])).toEqual(['echo typed']);
  });

  it('is not recorded or learned when the exit comes while the kill is still going out', async () => {
    const env = await fresh();
    const exit = await watching(env, { p1: { tab: 't1', code: 1 } });
    const id = submitTo(env, away, 'p1');
    const lookups = request.getMockImplementation()!;
    let finishKill!: () => void;
    request.mockImplementation(async (command: string, config?: never) => {
      if (command === 'kill_terminal_process') {
        await new Promise<void>((resolve) => (finishKill = resolve));
        return undefined;
      }
      return lookups(command, config);
    });

    const killing = env.TerminalService.killProcess('p1');
    await exit('p1');
    finishKill();
    await killing;

    expect(env.store.getEntry('t1', id)?.running).toBe(false);
    expect(env.store.getEntry('t1', id)?.exitCode).toBeUndefined();
    expect(env.store.getTabHistory('t1')).toHaveLength(1);
    expect(collectCommandPattern).not.toHaveBeenCalled();
    expect(env.blocks.getLatestBlock('t1')).toMatchObject({ status: 'failed' });
  });

  it('is recorded as usual when the kill failed and the process then ended by itself', async () => {
    const env = await fresh();
    const exit = await watching(env, { p1: { tab: 't1', code: 0 } });
    const id = submitTo(env, 'sleep 1', 'p1');
    const lookups = request.getMockImplementation()!;
    request.mockImplementation(async (command: string, config?: never) => {
      if (command === 'kill_terminal_process') throw new Error('access denied');
      return lookups(command, config);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(env.TerminalService.killProcess('p1')).rejects.toThrow('access denied');
    await exit('p1');

    expect(env.store.getEntry('t1', id)).toMatchObject({ running: false, exitCode: 0 });
    expect(collectCommandPattern.mock.calls.map((c) => c[0])).toEqual(['sleep 1']);
  });
});

/**
 * A command sent from the command bar is listed as running before it is sent. When it cannot
 * be sent nothing will ever report it, and the row would wait for, and be completed by, the
 * shell's next report (QA-337, review).
 */
describe('a command that could not be sent', () => {
  const sendFails = () =>
    request.mockImplementation(async (command: string) => {
      if (command === 'send_terminal_input') throw new Error('No stdin handle found for process');
      return [];
    });

  it('is not left in history waiting, and says why to its caller', async () => {
    const { TerminalService, store } = await fresh();
    sendFails();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    const sent = TerminalService.submitCommand('t1', 'p1', 'ls', 'ls\r\n');
    await expect(sent).rejects.toThrow('No stdin handle found');

    expect(store.getTabHistory('t1')).toEqual([]);
    expect(logged).toHaveBeenCalled();
  });

  it('is not what the next report completes, and is not tracked for the exit', async () => {
    const { TerminalService, store } = await fresh();
    sendFails();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(TerminalService.submitCommand('t1', 'p1', 'ls', 'ls\r\n')).rejects.toThrow();

    TerminalService.recordCompletedCommand('t1', {
      command: 'echo typed',
      output: '',
      exitCode: 0,
      processId: 'p1',
    });
    await TerminalService.completeCurrentCommand(0, 't1', 'p1');

    expect(store.getTabHistory('t1').map((e) => e.command)).toEqual(['echo typed']);
    expect(collectCommandPattern.mock.calls.map((c) => c[0])).toEqual(['echo typed']);
  });

  it('is listed as running once it is sent', async () => {
    const { TerminalService, store } = await fresh();

    await TerminalService.submitCommand('t1', 'p1', 'ls', 'ls\r\n');

    expect(store.getTabHistory('t1')).toMatchObject([
      { command: 'ls', running: true, processId: 'p1' },
    ]);
  });
});

describe('commands in a shell without integration (QA-360)', () => {
  const CR = '\r';
  it('learns each command as it is sent, and the exit does not learn the last again', async () => {
    const { TerminalService } = await fresh();

    await TerminalService.submitCommand('t1', 'p1', 'echo one', 'echo one' + CR, {
      learnNow: true,
    });
    await TerminalService.submitCommand('t1', 'p1', 'echo two', 'echo two' + CR, {
      learnNow: true,
    });
    await TerminalService.completeCurrentCommand(0, 't1', 'p1');

    expect(collectCommandPattern.mock.calls.map((c) => c[0])).toEqual(['echo one', 'echo two']);
  });

  it('learns nothing for a command that could not be sent', async () => {
    const { TerminalService } = await fresh();
    request.mockRejectedValue(new Error('No stdin handle found'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      TerminalService.submitCommand('t1', 'p1', 'ls', 'ls' + CR, { learnNow: true })
    ).rejects.toThrow();

    expect(collectCommandPattern).not.toHaveBeenCalled();
  });
});
