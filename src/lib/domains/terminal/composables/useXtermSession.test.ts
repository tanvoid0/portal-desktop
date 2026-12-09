import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalOutput } from '../types';

const mocks = vi.hoisted(() => ({
  createTerminalProcess: vi.fn(),
  subscribeProcessOutput: vi.fn(),
  sendProcessInput: vi.fn(),
  resizeTerminalProcess: vi.fn(),
  killTerminalProcess: vi.fn(),
  getProcessExitCode: vi.fn(),
  toastError: vi.fn(),
  logWarn: vi.fn(),
  registerProcessTab: vi.fn(),
  appendToRunningBlock: vi.fn(),
  /** The data handler xterm was given, the way the app registers it. */
  onData: { current: null as null | ((data: string) => void) },
  /** A parser that never gets to a write: its callback never fires. */
  parserStalled: { current: false },
  /** Everything written to the terminal, in order. */
  written: [] as string[],
}));

/**
 * xterm: parses a cursor-position query out of what it is written and answers like the real
 * one. Like the real one it parses a write a task later: the cursor only moves, and the write
 * callback only fires, once the data is through.
 */
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 120;
    rows = 30;
    element = { isConnected: true };
    buffer = { active: { length: 0, getLine: () => null, cursorX: 0, cursorY: 0 } };
    loadAddon() {}
    open() {}
    focus() {}
    clear() {}
    dispose() {}
    onKey() {}
    onData(handler: (data: string) => void) {
      mocks.onData.current = handler;
    }
    write(data: string, callback?: () => void) {
      mocks.written.push(data);
      if (data.includes('\x1b[6n')) mocks.onData.current?.('\x1b[1;1R');
      if (mocks.parserStalled.current) return;
      setTimeout(() => {
        const lines = data.split('\n');
        if (lines.length > 1) {
          this.buffer.active.cursorY += lines.length - 1;
          this.buffer.active.cursorX = 0;
        }
        this.buffer.active.cursorX += lines[lines.length - 1].length;
        callback?.();
      }, 0);
    }
  },
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock('$lib/utils/tauri', () => ({ isTauriEnvironment: () => true }));
vi.mock('$lib/domains/shared', () => ({
  logger: {
    createScoped: () => ({ debug() {}, info() {}, warn: mocks.logWarn, error() {} }),
  },
}));
vi.mock('$lib/utils/toast', () => ({ toast: { error: mocks.toastError } }));
vi.mock('../theme', () => ({ resolveXtermTheme: () => ({}) }));
vi.mock('../stores/sessionStore', () => ({
  sessionStore: { saveSession: vi.fn(), loadSession: vi.fn() },
}));
vi.mock('../stores/commandBlockStore', () => ({
  commandBlockStore: {
    registerProcessTab: mocks.registerProcessTab,
    appendToRunningBlock: mocks.appendToRunningBlock,
  },
}));
vi.mock('./useTerminalProcess', () => ({
  createTerminalProcess: mocks.createTerminalProcess,
  subscribeProcessOutput: mocks.subscribeProcessOutput,
  sendProcessInput: mocks.sendProcessInput,
  resizeTerminalProcess: mocks.resizeTerminalProcess,
  killTerminalProcess: mocks.killTerminalProcess,
  getProcessExitCode: mocks.getProcessExitCode,
}));

import { XtermSession } from './useXtermSession';

const settings = {
  defaultShell: 'bash',
  workingDirectory: '',
  fontSize: 14,
  fontFamily: 'mono',
  cursorStyle: 'block',
  scrollbackLines: 1000,
} as never;

const cursorQuery: TerminalOutput = {
  process_id: 'p1',
  output_type: 'stdout',
  content: '\x1b[6n',
  timestamp: 't',
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    if ('mockReset' in mock) mock.mockReset();
  }
  mocks.onData.current = null;
  mocks.parserStalled.current = false;
  mocks.written.length = 0;
  mocks.createTerminalProcess.mockResolvedValue({ id: 'p1' });
  mocks.sendProcessInput.mockResolvedValue(undefined);
  mocks.resizeTerminalProcess.mockResolvedValue(undefined);
  mocks.killTerminalProcess.mockResolvedValue(undefined);
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal('requestAnimationFrame', () => 0);
});

/**
 * QA-309. On Windows a tab's shell does not start until the terminal answers ConPTY's
 * cursor query, and the answer is sent from xterm's `onData`, which forwards only while
 * the session is connected. Output held since the spawn is handed to the handler while
 * subscribing, so the session must already be connected by then.
 */
describe('an interactive session starting a shell', () => {
  it('answers the cursor query that is waiting for it when the subscription is made', async () => {
    mocks.subscribeProcessOutput.mockImplementation(async (_id, handler) => {
      // The bus replays what was held since the spawn before it hands back.
      handler(cursorQuery);
      return () => {};
    });
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });

    await session.mount({} as HTMLElement);

    expect(mocks.sendProcessInput).toHaveBeenCalledWith('p1', '\x1b[1;1R', 't1', {
      coalesce: true,
    });
  });

  it('answers a query that arrives right after the subscription as well', async () => {
    let live: (o: TerminalOutput) => void = () => {};
    mocks.subscribeProcessOutput.mockImplementation(async (_id, handler) => {
      live = handler;
      return () => {};
    });
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });
    await session.mount({} as HTMLElement);

    live(cursorQuery);

    expect(mocks.sendProcessInput).toHaveBeenCalledWith('p1', '\x1b[1;1R', 't1', {
      coalesce: true,
    });
  });

  it('is connected and mapped to its tab before the subscription is made', async () => {
    let connectedAtSubscribe: boolean | undefined;
    let mappedAtSubscribe = false;
    mocks.registerProcessTab.mockImplementation(() => {
      mappedAtSubscribe = true;
    });
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });
    mocks.subscribeProcessOutput.mockImplementation(async () => {
      connectedAtSubscribe = session.isConnected;
      return () => {};
    });

    await session.mount({} as HTMLElement);

    expect(connectedAtSubscribe).toBe(true);
    expect(mappedAtSubscribe).toBe(true);
    expect(mocks.registerProcessTab).toHaveBeenCalledWith('p1', 't1');
  });

  it('stays unconnected, and sends nothing, when the shell could not be started', async () => {
    mocks.createTerminalProcess.mockResolvedValue(null);
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });

    await session.mount({} as HTMLElement);
    mocks.onData.current?.('\x1b[1;1R');

    expect(session.isConnected).toBe(false);
    expect(mocks.subscribeProcessOutput).not.toHaveBeenCalled();
    expect(mocks.sendProcessInput).not.toHaveBeenCalled();
  });
});

describe('a oneshot session', () => {
  it('is connected before it subscribes and hands held output to the terminal', async () => {
    let connectedAtSubscribe: boolean | undefined;
    const session = new XtermSession({
      tabId: 't1',
      settings,
      mode: 'oneshot',
      oneshotCommand: 'echo hi',
    });
    mocks.subscribeProcessOutput.mockImplementation(async (_id, handler) => {
      connectedAtSubscribe = session.isConnected;
      handler(cursorQuery);
      return () => {};
    });

    await session.mount({} as HTMLElement);

    expect(connectedAtSubscribe).toBe(true);
    expect(mocks.sendProcessInput).toHaveBeenCalledWith('p1', '\x1b[1;1R', 't1', {
      coalesce: true,
    });
  });
});

/**
 * NEW-A. Keys typed in the terminal may share a write when they queue up behind one still on
 * its way; a command line sent from outside the keyboard is a write of its own.
 */
describe('input from an interactive session', () => {
  it('lets typed keys be sent together, and a command not be mixed with them', async () => {
    mocks.subscribeProcessOutput.mockImplementation(async () => () => {});
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });
    await session.mount({} as HTMLElement);

    mocks.onData.current?.('e');
    await session.sendCommand('ls');

    expect(mocks.sendProcessInput).toHaveBeenNthCalledWith(1, 'p1', 'e', 't1', { coalesce: true });
    expect(mocks.sendProcessInput).toHaveBeenNthCalledWith(
      2,
      'p1',
      expect.stringMatching(/^ls\r?\n$/),
      't1'
    );
  });
});

/**
 * A shell that exited on its own leaves the session connected, so every key typed after it
 * fails. The log gets each failure; the user is told once, with the reason.
 */
describe('keys typed into a shell that has ended', () => {
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  async function mounted(mode: 'interactive' | 'oneshot' = 'interactive') {
    mocks.subscribeProcessOutput.mockImplementation(async () => () => {});
    const session = new XtermSession({
      tabId: 't1',
      settings,
      mode,
      ...(mode === 'oneshot' ? { oneshotCommand: 'echo hi' } : {}),
    });
    await session.mount({} as HTMLElement);
    return session;
  }

  it('log every failure and show one toast that says why and what to do', async () => {
    await mounted();
    mocks.sendProcessInput.mockRejectedValue(new Error('No stdin handle found for process'));

    for (const key of ['a', 'b', 'c']) mocks.onData.current?.(key);
    await flush();

    expect(mocks.logWarn).toHaveBeenCalledTimes(3);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Could not send input to the terminal',
      expect.stringContaining('The shell in this tab has ended — open a new tab.')
    );
    expect(mocks.toastError.mock.calls[0][1]).toContain('No stdin handle found for process');
  });

  it('show the toast again only for a different reason', async () => {
    await mounted();
    mocks.sendProcessInput.mockRejectedValue(new Error('No stdin handle found for process'));
    mocks.onData.current?.('a');
    await flush();
    mocks.sendProcessInput.mockRejectedValue(new Error('Failed to send input: pipe closed'));

    mocks.onData.current?.('b');
    mocks.onData.current?.('c');
    await flush();

    expect(mocks.toastError).toHaveBeenCalledTimes(2);
    expect(mocks.toastError.mock.calls[1][1]).toBe('Failed to send input: pipe closed');
  });

  it('show nothing when the keys get through', async () => {
    await mounted();

    mocks.onData.current?.('a');
    await flush();

    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it('are logged but not toasted in a script one-shot terminal, which has no tab to reopen', async () => {
    await mounted('oneshot');
    mocks.sendProcessInput.mockRejectedValue(new Error('No stdin handle found for process'));

    mocks.onData.current?.('a');
    await flush();

    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});

/**
 * QA-321. ConPTY's startup cursor query is answered by the backend with the position it is
 * given at spawn: a oneshot's header is already on screen, and the shell has to start below it.
 */
describe('the cursor position the session gives the backend', () => {
  it('is 1;1 for a fresh interactive terminal', async () => {
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });

    await session.mount({} as HTMLElement);

    expect(mocks.createTerminalProcess).toHaveBeenCalledWith(
      expect.objectContaining({ cursorRow: 1, cursorCol: 1 })
    );
  });

  it('is the row below the header for a oneshot, though xterm parses the header a task later', async () => {
    const session = new XtermSession({
      tabId: 't1',
      settings,
      mode: 'oneshot',
      oneshotCommand: 'echo hi',
    });

    await session.mount({} as HTMLElement);

    expect(mocks.createTerminalProcess).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'echo hi', cursorRow: 3, cursorCol: 1 })
    );
  });

  it('does not wait forever for a parser that never calls back', async () => {
    vi.useFakeTimers();
    try {
      mocks.parserStalled.current = true;
      const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });
      const mounted = session.mount({} as HTMLElement);

      await vi.advanceTimersByTimeAsync(300);
      await mounted;

      expect(mocks.createTerminalProcess).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * QA-329. Output is linkified a path at a time, so the last stretch of each chunk is held back
 * in case a path continues in the next one. When the shell then goes quiet nothing comes to push
 * it out: 60 lines stopped at line 41, with no prompt, until the shell printed again.
 */
describe('output held back while looking for file paths', () => {
  const stdout = (content: string): TerminalOutput => ({
    process_id: 'p1',
    output_type: 'stdout',
    content,
    timestamp: 't',
  });
  const shown = () => mocks.written.join('');

  async function started() {
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });
    await session.mount({} as HTMLElement);
    mocks.written.length = 0;
    vi.useFakeTimers();
    return session;
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is written out once the shell goes quiet, prompt included', async () => {
    const session = await started();
    const lines = 'line of output\n'.repeat(60);

    session.handleOutput(stdout(lines));
    session.handleOutput(stdout('PS C:\\work> '));
    await vi.advanceTimersByTimeAsync(500);

    expect(shown()).toBe(`${lines}PS C:\\work> `);
  });

  it('shows a short chunk at once, without waiting for the shell to go quiet', async () => {
    const session = await started();

    session.handleOutput(stdout('$ '));

    expect(shown()).toBe('$ ');
  });

  it('writes what it held only once, when more output follows it', async () => {
    const session = await started();

    session.handleOutput(stdout('a'.repeat(300)));
    session.handleOutput(stdout('b'.repeat(10)));
    await vi.advanceTimersByTimeAsync(500);

    expect(shown()).toBe('a'.repeat(300) + 'b'.repeat(10));
  });

  it('keeps a path that continues in the next chunk in one link', async () => {
    const session = await started();
    const path = '/home/dev/projects/portal/src/main.rs';
    const split = path.length - 7;

    session.handleOutput(stdout('x'.repeat(300) + path.slice(0, split)));
    session.handleOutput(stdout(path.slice(split) + '\n'));
    await vi.advanceTimersByTimeAsync(500);

    expect(shown()).toContain(`\x1b]8;;file://${path}\x07${path}\x1b]8;;\x07`);
  });

  it('writes nothing to a terminal that was closed meanwhile', async () => {
    const session = await started();

    session.handleOutput(stdout('a'.repeat(300)));
    const before = shown();
    await session.destroy();
    await vi.advanceTimersByTimeAsync(500);

    expect(shown()).toBe(before);
  });
});

/**
 * QA-317. A shell that cannot be started (a profile Portal cannot open, a saved shell name
 * the backend refuses) used to leave a blank terminal with the reason only in the console.
 */
describe('a shell that could not be started', () => {
  it('says why inside the terminal', async () => {
    mocks.createTerminalProcess.mockRejectedValue(new Error('`Ubuntu` is not a recognised shell'));
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });

    await expect(session.mount({} as HTMLElement)).rejects.toThrow('not a recognised shell');
    session.showStartError('`Ubuntu` is not a recognised shell');

    const shown = mocks.written.join('');
    expect(shown).toContain('Could not start the shell: `Ubuntu` is not a recognised shell');
    expect(shown).toContain('Close this tab and open a new one');
  });

  it('never writes control bytes from the reason into the terminal', () => {
    const session = new XtermSession({ tabId: 't1', settings, mode: 'display' });
    session.terminal = { write: (data: string) => mocks.written.push(data) } as never;

    session.showStartError('bad\x1b[2Jname\x07\r\nnext');

    const shown = mocks.written.join('');
    expect(shown).not.toContain('\x1b[2J');
    expect(shown).not.toContain('\x07');
    expect(shown).toContain('bad [2Jname next');
  });

  it('does nothing when there is no terminal yet', () => {
    const session = new XtermSession({ tabId: 't1', settings, mode: 'interactive' });
    expect(() => session.showStartError('x')).not.toThrow();
  });
});
