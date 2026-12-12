import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { request, toastError, logError, logWarn } = vi.hoisted(() => ({
  request: vi.fn(),
  toastError: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: request,
}));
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
  for (let i = 0; i < 50; i++) await Promise.resolve();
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
    const data = saves[0][1];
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
    expect(saves[0][1].entries.map((e: { command: string }) => e.command)).toEqual(['c', 'b', 'a']);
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
    expect(saves[1][1]).toEqual({ tabId: 't1', entries: [] });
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
    expect(callsTo('save_command_history')[0][1].entries[0]).toMatchObject({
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
    expect(request).toHaveBeenCalledWith('load_command_history', { tabId: 't1' });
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

    // Moves the clock only: the retry timers armed by the failures stay out of this test.
    vi.setSystemTime(Date.now() + FAILURE_TOAST_COOLDOWN_MS);
    store.addEntry('t1', { command: 'c', output: '' });
    await store.flush('t1');
    expect(toastError).toHaveBeenCalledTimes(2);
  });

  it('is tried again later each time, a few times, then waits for the next change', async () => {
    saveFails = new Error('database is locked');
    const {
      commandHistoryStore: store,
      SAVE_DELAY_MS,
      SAVE_RETRY_DELAY_MS,
      MAX_SAVE_RETRIES,
    } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(1);

    // 2 s, 4 s, 8 s ...: each retry waits twice as long as the one before.
    let waited = 0;
    for (let retry = 1; retry <= MAX_SAVE_RETRIES; retry++) {
      const delay = SAVE_RETRY_DELAY_MS * 2 ** (retry - 1);
      await vi.advanceTimersByTimeAsync(delay - 1);
      await settle();
      expect(callsTo('save_command_history')).toHaveLength(retry);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(callsTo('save_command_history')).toHaveLength(retry + 1);
      waited += delay;
    }
    expect(waited).toBe(SAVE_RETRY_DELAY_MS * (2 ** MAX_SAVE_RETRIES - 1));

    // Every failure is logged, including the one that gives up.
    expect(logError).toHaveBeenCalledTimes(MAX_SAVE_RETRIES + 1 + 1);

    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(MAX_SAVE_RETRIES + 1);

    // The next change starts again, and what the failed saves missed goes out with it.
    saveFails = null;
    store.addEntry('t1', { command: 'b', output: '' });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    const saves = callsTo('save_command_history');
    expect(saves).toHaveLength(MAX_SAVE_RETRIES + 2);
    expect(saves[saves.length - 1][1].entries.map((e: { command: string }) => e.command)).toEqual([
      'b',
      'a',
    ]);
  });

  it('stops retrying once a save succeeds', async () => {
    saveFails = new Error('database is locked');
    const { commandHistoryStore: store, SAVE_DELAY_MS, SAVE_RETRY_DELAY_MS } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();

    saveFails = null;
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_DELAY_MS);
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(2);
  });

  it('is tried again when it was skipped because the stored history could not be read', async () => {
    loadFails = new Error('database is locked');
    const { commandHistoryStore: store, SAVE_DELAY_MS, SAVE_RETRY_DELAY_MS } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(0);

    loadFails = null;
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_DELAY_MS);
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(1);
    expect(callsTo('save_command_history')[0][1].entries).toHaveLength(1);
  });
});

describe('a command ending, when the shell words it differently', () => {
  const submit = (
    store: Awaited<ReturnType<typeof freshStore>>['commandHistoryStore'],
    text: string
  ) => store.addEntry('t1', { command: text, output: '', duration: 0, running: true });

  it('completes the oldest submitted entry and keeps the text the user sent', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = submit(store, 'ls | grep x');

    const done = store.recordCompleted(
      't1',
      { command: 'grep x', output: 'x.txt', exitCode: 0, duration: 8 },
      { anyPending: true }
    );

    expect(store.getTabHistory('t1')).toHaveLength(1);
    expect(done?.id).toBe(id);
    expect(store.getEntry('t1', id)).toMatchObject({
      command: 'ls | grep x',
      output: 'x.txt',
      exitCode: 0,
      duration: 8,
      running: false,
    });
  });

  it('takes the entry with the same text before an older one with other text', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const first = submit(store, 'a');
    const second = submit(store, 'b');

    store.recordCompleted('t1', { command: 'b', output: '', exitCode: 0 }, { anyPending: true });

    expect(store.getEntry('t1', first)?.running).toBe(true);
    expect(store.getEntry('t1', second)?.running).toBe(false);
  });

  it('takes the oldest submitted entry when none has the same text', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const first = submit(store, 'a');
    const second = submit(store, 'b');

    store.recordCompleted(
      't1',
      { command: 'other', output: '', exitCode: 1 },
      { anyPending: true }
    );

    expect(store.getEntry('t1', first)).toMatchObject({ running: false, exitCode: 1 });
    expect(store.getEntry('t1', second)?.running).toBe(true);
    expect(store.getTabHistory('t1')).toHaveLength(2);
  });

  it('completes the oldest submitted entry even when the shell names no command', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = submit(store, 'a');

    store.recordCompleted('t1', { command: '', output: 'o', exitCode: 0 }, { anyPending: true });

    expect(store.getEntry('t1', id)).toMatchObject({ running: false, output: 'o' });
  });

  it('adds an entry only when nothing is submitted and waiting', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = submit(store, 'a');
    store.recordCompleted('t1', { command: 'a', output: '', exitCode: 0 }, { anyPending: true });

    const added = store.recordCompleted(
      't1',
      { command: 'typed in xterm', output: 'x', exitCode: 0 },
      { anyPending: true }
    );

    expect(store.getTabHistory('t1')).toHaveLength(2);
    expect(added).toMatchObject({ command: 'typed in xterm' });
    expect(added?.id).not.toBe(id);
  });

  it('adds nothing for an unnamed command when nothing is waiting', async () => {
    const { commandHistoryStore: store } = await freshStore();
    expect(
      store.recordCompleted('t1', { command: '', output: 'x' }, { anyPending: true })
    ).toBeUndefined();
    expect(store.getTabHistory('t1')).toEqual([]);
  });

  it('without anyPending (the process exit) an unrelated command is added, not merged', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const waiting = submit(store, 'dir');

    store.recordCompleted('t1', { command: 'exit', output: '', exitCode: 0 });

    expect(store.getTabHistory('t1')).toHaveLength(2);
    expect(store.getEntry('t1', waiting)?.running).toBe(true);
  });

  it('stops waiting for an entry that was submitted long ago and never finished', async () => {
    const { commandHistoryStore: store, STALE_RUNNING_MS } = await freshStore();
    const stale = submit(store, 'sleep 100000');
    vi.setSystemTime(Date.now() + STALE_RUNNING_MS + 1);
    const fresh = submit(store, 'ls');

    store.recordCompleted(
      't1',
      { command: 'whatever', output: '', exitCode: 0 },
      { anyPending: true }
    );

    // The stale entry is no longer running and was not completed in place of the fresh one.
    expect(store.getEntry('t1', stale)?.running).toBe(false);
    expect(store.getEntry('t1', stale)?.exitCode).toBeUndefined();
    expect(store.getEntry('t1', fresh)).toMatchObject({ running: false, exitCode: 0 });
    expect(store.getTabHistory('t1')).toHaveLength(2);
  });

  it('keeps an entry waiting until the bound is passed', async () => {
    const { commandHistoryStore: store, STALE_RUNNING_MS } = await freshStore();
    const id = submit(store, 'build');
    vi.setSystemTime(Date.now() + STALE_RUNNING_MS - 1);

    store.recordCompleted('t1', { command: 'build', output: '', exitCode: 0 });

    expect(store.getEntry('t1', id)).toMatchObject({ running: false, exitCode: 0 });
    expect(store.getTabHistory('t1')).toHaveLength(1);
  });
});

describe('memory', () => {
  it('keeps only the tail of a huge output, for added and completed entries alike', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const { MAX_PERSISTED_OUTPUT } = await import('../utils/normalizeCommandHistory');
    const huge = `${'x'.repeat(MAX_PERSISTED_OUTPUT * 3)}\nTHE END`;

    const added = store.addEntry('t1', { command: 'big', output: huge });
    const submitted = store.addEntry('t1', { command: 'big2', output: '', running: true });
    store.recordCompleted('t1', { command: 'big2', output: huge, exitCode: 0 });

    for (const id of [added, submitted]) {
      const output = store.getEntry('t1', id)?.output ?? '';
      expect(output.length).toBeLessThanOrEqual(MAX_PERSISTED_OUTPUT);
      expect(output.endsWith('THE END')).toBe(true);
    }
  });
});

describe('clearing while a load is under way', () => {
  it('does not bring the stored rows back', async () => {
    let release: (rows: unknown[]) => void = () => {};
    request.mockImplementation(async (command: string) =>
      command === 'load_command_history'
        ? new Promise((resolve) => {
            release = resolve;
          })
        : undefined
    );
    const { commandHistoryStore: store } = await freshStore();

    const loading = store.loadFromBackend('t1');
    store.clearHistory('t1');
    release([
      {
        id: 'old',
        tab_id: 't1',
        timestamp: '2020-01-01T00:00:00.000Z',
        command: 'echo old',
        output: '',
        exit_code: 0,
        duration: 1,
        intercepted: null,
      },
    ]);
    await loading;

    expect(store.getTabHistory('t1')).toEqual([]);
    await store.flush('t1');
    expect(callsTo('save_command_history')[0][1]).toEqual({ tabId: 't1', entries: [] });
  });
});

describe('closing a tab', () => {
  it('forgets its history and deletes the stored rows', async () => {
    const { commandHistoryStore: store } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });
    store.addEntry('t2', { command: 'b', output: '' });
    store.setSearchQuery('a');

    await store.dropTab('t1');

    expect(store.getTabHistory('t1')).toEqual([]);
    expect(store.getFilteredHistory('t1')).toEqual([]);
    expect(store.getTabHistory('t2')).toHaveLength(1); // other tabs are not touched
    expect(request).toHaveBeenCalledWith('clear_command_history', { tabId: 't1' });
    expect(callsTo('clear_command_history')).toHaveLength(1);
  });

  it('does not save what was waiting for the timer', async () => {
    const { commandHistoryStore: store, SAVE_DELAY_MS } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });

    await store.dropTab('t1');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 5);
    await settle();

    expect(callsTo('save_command_history')).toHaveLength(0);
  });

  it('ignores what a dying process records afterwards', async () => {
    const { commandHistoryStore: store, SAVE_DELAY_MS } = await freshStore();
    await store.dropTab('t1');

    expect(store.addEntry('t1', { command: 'exit', output: '' })).toBe('');
    expect(store.recordCompleted('t1', { command: 'exit', output: '' })).toBeUndefined();
    await store.flush('t1');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 5);
    await settle();

    expect(store.getTabHistory('t1')).toEqual([]);
    expect(callsTo('save_command_history')).toHaveLength(0);
    expect(callsTo('load_command_history')).toHaveLength(0);
  });

  it('deletes after a save under way, so the stored rows are the last thing written', async () => {
    let finishSave: () => void = () => {};
    request.mockImplementation(async (command: string) => {
      if (command === 'load_command_history') return [];
      if (command === 'save_command_history') {
        await new Promise<void>((resolve) => {
          finishSave = resolve;
        });
      }
      return undefined;
    });
    const { commandHistoryStore: store } = await freshStore();
    store.addEntry('t1', { command: 'a', output: '' });
    const flushing = store.flush('t1');
    await settle();
    expect(callsTo('save_command_history')).toHaveLength(1);

    const dropping = store.dropTab('t1');
    await settle();
    expect(callsTo('clear_command_history')).toHaveLength(0); // waits for the save

    finishSave();
    await flushing;
    await dropping;
    expect(request.mock.calls.map(([name]) => name)).toEqual([
      'load_command_history',
      'save_command_history',
      'clear_command_history',
    ]);
  });

  it('ignores a load that was under way', async () => {
    let release: (rows: unknown[]) => void = () => {};
    request.mockImplementation(async (command: string) =>
      command === 'load_command_history'
        ? new Promise((resolve) => {
            release = resolve;
          })
        : undefined
    );
    const { commandHistoryStore: store } = await freshStore();
    const loading = store.loadFromBackend('t1');

    await store.dropTab('t1');
    release([
      { id: 'old', tab_id: 't1', timestamp: '2020-01-01T00:00:00.000Z', command: 'x', output: '' },
    ]);
    await loading;

    expect(store.getTabHistory('t1')).toEqual([]);
  });

  it('tells the user and the log when the stored rows cannot be deleted', async () => {
    request.mockImplementation(async (command: string) => {
      if (command === 'clear_command_history') throw new Error('database is locked');
      return [];
    });
    const { commandHistoryStore: store } = await freshStore();

    await store.dropTab('t1');

    expect(logError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith(
      'Could not delete the terminal command history',
      'database is locked'
    );
  });
});

/** QA-337. A report completes only what was sent to the shell that made it. */
describe('commands sent to a shell that went away', () => {
  const sent = (
    store: Awaited<ReturnType<typeof freshStore>>['commandHistoryStore'],
    processId?: string
  ) =>
    store.addEntry('t1', { command: 'sleep 6', output: '', duration: 0, running: true, processId });

  it('are not completed by a report from another shell', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = sent(store, 'p1');

    store.recordCompleted(
      't1',
      { command: 'echo typed', output: '', exitCode: 0, processId: 'p2' },
      { anyPending: true }
    );

    expect(store.getEntry('t1', id)?.running).toBe(true);
    expect(store.getTabHistory('t1').map((e) => e.command)).toEqual(['echo typed', 'sleep 6']);
  });

  it('are not completed by a report of the same text from another shell either', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = sent(store, 'p1');

    store.recordCompleted('t1', { command: 'sleep 6', output: '', exitCode: 0, processId: 'p2' });

    expect(store.getEntry('t1', id)?.running).toBe(true);
    expect(store.getTabHistory('t1')).toHaveLength(2);
  });

  it('are completed by a report that names no process, as before', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = sent(store, 'p1');

    store.recordCompleted('t1', { command: 'sleep 6', output: '', exitCode: 0 });

    expect(store.getEntry('t1', id)).toMatchObject({ running: false, exitCode: 0 });
  });

  it('stop waiting when their shell is settled, in every tab, and no other shell does', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const mine = sent(store, 'p1');
    const theirs = sent(store, 'p2');
    const elsewhere = store.addEntry('t2', {
      command: 'ls',
      output: '',
      duration: 0,
      running: true,
      processId: 'p1',
    });

    store.settleProcess('p1');

    expect(store.getEntry('t1', mine)?.running).toBe(false);
    expect(store.getEntry('t2', elsewhere)?.running).toBe(false);
    expect(store.getEntry('t1', theirs)?.running).toBe(true);
  });

  it('are not saved with the process they were sent to', async () => {
    const { commandHistoryStore: store } = await freshStore();
    sent(store, 'p1');
    await vi.advanceTimersByTimeAsync(2000);
    await settle();

    const saved = callsTo('save_command_history')[0][1].entries[0];
    expect(saved).not.toHaveProperty('processId');
    expect(saved).not.toHaveProperty('process_id');
  });
});

/**
 * QA-337. A row with no exit code says why only if this run knows: its shell process ended, or
 * the shell reported the end without a code. It is memory only, like `running`.
 */
describe('why a command has no exit code', () => {
  const sent = (store: Awaited<ReturnType<typeof freshStore>>['commandHistoryStore']) =>
    store.addEntry('t1', {
      command: 'sleep 6',
      output: '',
      duration: 0,
      running: true,
      processId: 'p1',
    });

  it('is the process ending, for a row whose shell is settled', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = sent(store);

    store.settleProcess('p1');

    expect(store.getEntry('t1', id)).toMatchObject({ running: false, endedBy: 'process-exit' });
    expect(store.getEntry('t1', id)?.exitCode).toBeUndefined();
  });

  it('is what the caller says, for a completed row that came back without a code', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = sent(store);

    store.recordCompleted(
      't1',
      { command: 'sleep 6', output: '', duration: 6000 },
      { anyPending: true, endedBy: 'shell-report' }
    );

    expect(store.getEntry('t1', id)).toMatchObject({ running: false, endedBy: 'shell-report' });
  });

  it('is said for a command typed straight into the terminal as well', async () => {
    const { commandHistoryStore: store } = await freshStore();

    const entry = store.recordCompleted(
      't1',
      { command: 'ls', output: '' },
      { endedBy: 'process-exit' }
    );

    expect(entry).toMatchObject({ command: 'ls', endedBy: 'process-exit' });
  });

  it('is left off a row that has an exit code', async () => {
    const { commandHistoryStore: store } = await freshStore();
    const id = sent(store);

    store.recordCompleted(
      't1',
      { command: 'sleep 6', output: '', exitCode: 0 },
      { endedBy: 'shell-report' }
    );

    expect(store.getEntry('t1', id)?.exitCode).toBe(0);
    expect(store.getEntry('t1', id)?.endedBy).toBeUndefined();
  });

  it('is not saved, so a row read back from storage does not claim to know', async () => {
    const { commandHistoryStore: store } = await freshStore();
    sent(store);
    store.settleProcess('p1');
    await vi.advanceTimersByTimeAsync(2000);
    await settle();

    const saved = callsTo('save_command_history')[0][1].entries[0];
    expect(saved).not.toHaveProperty('endedBy');
    expect(saved).not.toHaveProperty('ended_by');
  });
});
