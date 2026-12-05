import { beforeEach, describe, expect, it, vi } from 'vitest';

const { request, collectCommandPattern } = vi.hoisted(() => ({
  request: vi.fn(),
  collectCommandPattern: vi.fn(),
}));

vi.mock('$lib/utils/invokeClient', () => ({ invokeClient: { request } }));
vi.mock('$lib/utils/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('$lib/domains/shared/services/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock('$lib/domains/learning', () => ({ patternCollector: { collectCommandPattern } }));
vi.mock('./terminalOutputBus', () => ({
  subscribeTerminalOutput: vi.fn(),
  ensureTerminalOutputListener: vi.fn(),
}));

/** The service and the store keep their state in module variables: each test gets fresh ones. */
async function fresh() {
  vi.resetModules();
  const { TerminalService } = await import('./terminalService');
  const { commandHistoryStore } = await import('../stores/commandHistoryStore');
  return { TerminalService, store: commandHistoryStore };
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

  it('is still learned from at exit, exactly as before', async () => {
    const env = await fresh();
    submit(env, 'echo hi');
    env.TerminalService.recordCompletedCommand('t1', {
      command: 'echo hi',
      output: '',
      exitCode: 0,
    });

    await env.TerminalService.completeCurrentCommand(0, 't1');

    expect(collectCommandPattern).toHaveBeenCalledTimes(1);
    expect(collectCommandPattern).toHaveBeenCalledWith('echo hi', true, undefined);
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
  });
});
