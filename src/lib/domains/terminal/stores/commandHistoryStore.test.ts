import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { request, toastError, logError, logWarn } = vi.hoisted(() => ({
  request: vi.fn(),
  toastError: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('$lib/utils/invokeClient', () => ({ invokeClient: { request } }));
vi.mock('$lib/utils/toast', () => ({ toast: { error: toastError } }));
vi.mock('$lib/domains/shared/services/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: logWarn, error: logError }),
}));

/** The module is a singleton holding the history, so every test gets its own copy. */
async function freshStore() {
  vi.resetModules();
  return await import('./commandHistoryStore');
}

/** Rows `load_command_history` answers with, in the Rust snake_case shape. */
let storedRows: unknown[] = [];
let loadFails: Error | null = null;
let saveFails: Error | null = null;

const callsTo = (command: string) => request.mock.calls.filter(([name]) => name === command);
/** Lets a save chained behind a timer run to its end. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  storedRows = [];
  loadFails = null;
  saveFails = null;
  request.mockReset();
  toastError.mockReset();
  logError.mockReset();
  logWarn.mockReset();
  request.mockImplementation(async (command: string) => {
    if (command === 'load_command_history') {
      if (loadFails) throw loadFails;
      return storedRows;
    }
    if (command === 'save_command_history' && saveFails) throw saveFails;
    return undefined;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reads (QA-306)', () => {
  // A read that notifies subscribers is what threw state_unsafe_mutation: the History panel
  // is a subscriber that assigns $state, and the command bar read inside a $derived.
  it('do not notify subscribers', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = store.addEntry('t1', { command: 'ls', output: '' });
    const seen = vi.fn();
    const unsubscribe = store.subscribe(seen);
    seen.mockClear(); // the call every subscriber gets when it subscribes

    store.getTabHistory('t1');
    store.getEntry('t1', id);
    store.getFilteredHistory('t1');

    expect(seen).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('return what is stored', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const first = store.addEntry('t1', { command: 'ls', output: '' });
    const second = store.addEntry('t1', { command: 'pwd', output: '' });

    expect(store.getTabHistory('t1').map((e) => e.id)).toEqual([second, first]);
    expect(store.getEntry('t1', first)?.command).toBe('ls');
    expect(store.getEntry('t1', 'missing')).toBeUndefined();
    expect(store.getTabHistory('other')).toEqual([]);
    expect(store.getFilteredHistory('t1')).toHaveLength(2);

    store.setSearchQuery('pw');
    expect(store.getFilteredHistory('t1').map((e) => e.command)).toEqual(['pwd']);
  });
});

describe('saving (QA-304)', () => {
  it('sends the entries with the snake_case keys the backend reads', async () => {
    const { commandHistoryStore: store, SAVE_DELAY_MS } = await freshStore();
    store.addEntry('t1', { command: 'echo hi', output: 'hi', exitCode: 0, duration: 7 });

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();

    const saves = callsTo('save_command_history');
    expect(saves).toHaveLength(1);
    const { data } = saves[0][1];
    expect(data.tabId).toBe('t1');
    expect(Object.keys(data.entries[0]).sort()).toEqual(
      [
        'command',
        'duration',
        'exit_code',
        'id',
        'intercepted',
        'output',
        'tab_id',
        'timestamp',
      ].sort()
    );
    expect(data.entries[0]).toMatchObject({
      tab_id: 't1',
      command: 'echo hi',
      exit_code: 0,
      duration: 7,
    });
  });

  it('writes a burst of commands once, after the delay', async () => {
    const { commandHistoryStore: store, SAVE_DELAY_MS } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });
    store.addEntry('t1', { command: 'b', output: '' });
    store.addEntry('t1', { command: 'c', output: '' });

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
    expect(callsTo('save_command_history')).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    await settle();
    const saves = callsTo('save_command_history');
    expect(saves).toHaveLength(1);
    expect(saves[0][1].data.entries.map((e: { command: string }) => e.command)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });

  it('flush sends the unsaved changes immediately, and the timer does not send them again', async () => {
    const { commandHistoryStore: store, SAVE_DELAY_MS } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });

    await store.flush('t1');
    expect(callsTo('save_command_history')).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(1);
  });

  it('flush of a tab without changes sends nothing', async () => {
    const { commandHistoryStore: store } = await freshStore();
    await store.flush('t1');
    expect(request).not.toHaveBeenCalled();
  });

  it('flushes when the page is hidden or unloaded', async () => {
    const handlers: Record<string, () => void> = {};
    vi.stubGlobal('window', {
      addEventListener: (name: string, fn: () => void) => {
        handlers[name] = fn;
      },
    });
    const { commandHistoryStore: store } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });

    expect(Object.keys(handlers).sort()).toEqual(['beforeunload', 'pagehide']);
    handlers.pagehide();
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(1);
  });

  it('saves the empty list when history is cleared, so a reload does not bring it back', async () => {
    const { commandHistoryStore: store } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });
    await store.flush('t1');

    store.clearHistory('t1');
    await store.flush('t1');

    const saves = callsTo('save_command_history');
    expect(saves).toHaveLength(2);
    expect(saves[1][1].data).toEqual({ tabId: 't1', entries: [] });
  });
});

describe('a command ending', () => {
  it('completes the entry added at submit instead of adding a second, and saves it', async () => {
    const { commandHistoryStore: store } = await freshStore();
    store.addEntry('t1', { command: 'echo hi', output: '', duration: 0, running: true });

    store.recordCompleted('t1', { command: 'echo hi', output: 'hi\n', exitCode: 0, duration: 5 });

    const entries = store.getTabHistory('t1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ output: 'hi', exitCode: 0, duration: 5, running: false });

    await store.flush('t1');
    expect(callsTo('save_command_history')[0][1].data.entries[0]).toMatchObject({
      exit_code: 0,
      duration: 5,
      output: 'hi',
    });
  });

  it('adds an entry for a command typed straight into the terminal', async () => {
    const { commandHistoryStore: store } = await freshStore();
    store.recordCompleted('t1', {
      command: 'git status',
      output: 'clean',
      exitCode: 1,
      duration: 9,
    });

    expect(store.getTabHistory('t1')).toHaveLength(1);
    expect(store.getTabHistory('t1')[0]).toMatchObject({ command: 'git status', exitCode: 1 });
  });

  it('completes the oldest running entry first when the same command runs twice', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const first = store.addEntry('t1', { command: 'ls', output: '', running: true });
    const second = store.addEntry('t1', { command: 'ls', output: '', running: true });

    store.recordCompleted('t1', { command: 'ls', output: 'a', exitCode: 0 });

    expect(store.getEntry('t1', first)?.running).toBe(false);
    expect(store.getEntry('t1', second)?.running).toBe(true);
  });

  it('does not record a result that names no command', async () => {
    const { commandHistoryStore: store } = await freshStore();
    store.recordCompleted('t1', { command: '  ', output: 'x' });
    expect(store.getTabHistory('t1')).toEqual([]);
  });
});

describe('loading (QA-304)', () => {
  it('maps the stored rows to the TS shape and keeps this session’s entries', async () => {
    storedRows = [
      {
        id: 'old',
        tab_id: 't1',
        timestamp: '2020-01-01T00:00:00.000Z',
        command: 'echo old',
        output: 'old',
        exit_code: 3,
        duration: 12,
        intercepted: null,
      },
    ];
    const { commandHistoryStore: store } = await freshStore();
    const now = store.addEntry('t1', { command: 'echo now', output: '' });

    expect(await store.loadFromBackend('t1')).toBe(true);

    const entries = store.getTabHistory('t1');
    expect(entries.map((e) => e.command)).toEqual(['echo now', 'echo old']);
    expect(entries[0].id).toBe(now);
    expect(entries[1]).toMatchObject({ id: 'old', tabId: 't1', exitCode: 3, duration: 12 });
    expect(entries[1].timestamp).toEqual(new Date('2020-01-01T00:00:00.000Z'));
    expect(request).toHaveBeenCalledWith('load_command_history', { data: { tabId: 't1' } });
  });

  it('reads a tab once', async () => {
    const { commandHistoryStore: store } = await freshStore();
    await store.loadFromBackend('t1');
    await store.loadFromBackend('t1');
    expect(callsTo('load_command_history')).toHaveLength(1);
  });

  it('tells the user and the log when it fails, and tries again next time', async () => {
    loadFails = new Error('database is locked');
    const { commandHistoryStore: store } = await freshStore();

    expect(await store.loadFromBackend('t1')).toBe(false);
    expect(toastError).toHaveBeenCalledWith(
      'Could not load the terminal command history',
      'database is locked'
    );
    expect(logError).toHaveBeenCalledTimes(1);

    loadFails = null;
    expect(await store.loadFromBackend('t1')).toBe(true);
    expect(callsTo('load_command_history')).toHaveLength(2);
  });

  it('does not save over history it could not read', async () => {
    loadFails = new Error('database is locked');
    const { commandHistoryStore: store, SAVE_DELAY_MS } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();

    expect(callsTo('save_command_history')).toHaveLength(0);
    expect(logWarn).toHaveBeenCalled();
  });
});

describe('a failing save', () => {
  it('is logged every time but shown to the user once per cooldown', async () => {
    saveFails = new Error('invalid args');
    const { commandHistoryStore: store, FAILURE_TOAST_COOLDOWN_MS } = await freshStore();

    store.addEntry('t1', { command: 'a', output: '' });
    await store.flush('t1');
    store.addEntry('t1', { command: 'b', output: '' });
    await store.flush('t1');

    expect(logError).toHaveBeenCalledTimes(2);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith(
      'Could not save the terminal command history',
      'invalid args'
    );

    await vi.advanceTimersByTimeAsync(FAILURE_TOAST_COOLDOWN_MS);
    store.addEntry('t1', { command: 'c', output: '' });
    await store.flush('t1');
    expect(toastError).toHaveBeenCalledTimes(2);
  });
});
