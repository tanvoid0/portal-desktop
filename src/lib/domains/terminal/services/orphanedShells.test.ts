import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalProcess } from '../types';

const { request, killProcess, toastError } = vi.hoisted(() => ({
  request: vi.fn(),
  killProcess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: request,
}));
vi.mock('$lib/utils/toast', () => ({ toast: { error: toastError } }));
vi.mock('$lib/domains/shared/services/logger', () => {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { createScoped: () => log }, createLogger: () => log };
});
vi.mock('$lib/domains/learning', () => ({
  patternCollector: { collectCommandPattern: vi.fn(), noteTyped: vi.fn() },
}));
vi.mock('./terminalService', () => ({ TerminalService: { killProcess } }));

/**
 * The service keeps what it knows about the page (its lock, the tabs it was loaded with) in
 * module variables, which a page loses when it is reloaded: each test gets fresh ones.
 */
async function fresh() {
  vi.resetModules();
  const service = await import('./orphanedShells');
  const { terminalActions, terminalStore } = await import('../stores/terminalStore');
  terminalActions.clearAll();
  return { ...service, terminalActions, terminalStore };
}

/** The page loaded at 12:00:00; shells started before that came from an earlier page. */
const LOADED = Date.parse('2026-12-16T12:00:00.000Z');

function shell(
  id: string,
  tab: string,
  { status = 'running', start = '2026-12-16T11:59:50.123456789+00:00' } = {}
): TerminalProcess {
  return {
    id,
    tab_id: tab,
    command: 'powershell.exe',
    working_directory: '',
    environment: {},
    status,
    start_time: start,
  };
}

/**
 * The Web Locks of one browser profile, shared by every page in it. `page()` is the `locks` of
 * one page; `close()` is that page going away, which releases whatever it held.
 */
function profile() {
  const held: { name: string; owner: number }[] = [];
  let next = 0;
  return {
    page() {
      const owner = next++;
      const locks = {
        request: vi.fn(async (name: string, _options: unknown, callback: () => unknown) => {
          held.push({ name, owner });
          return callback();
        }),
        query: vi.fn(async () => ({ held: held.map(({ name }) => ({ name })), pending: [] })),
      } as unknown as LockManager;
      return {
        locks,
        close: () => {
          for (let i = held.length - 1; i >= 0; i--) if (held[i].owner === owner) held.splice(i, 1);
        },
      };
    },
  };
}

beforeEach(() => {
  request.mockReset();
  killProcess.mockReset();
  killProcess.mockResolvedValue(undefined);
  toastError.mockReset();
});

/** QA-311. A reload skips every teardown: each one left the tab's old PowerShell running. */
describe('the shells an earlier page left behind', () => {
  const tabs = new Set(['tab-1', 'tab-2']);

  it('are the live shells of the restored tabs that started before this page loaded', async () => {
    const { findOrphanedShells } = await fresh();
    const old = shell('old', 'tab-1');

    expect(findOrphanedShells([old], tabs, LOADED)).toEqual([old]);
  });

  it('do not include the shell this page started, even one started a moment ago', async () => {
    const { findOrphanedShells } = await fresh();
    const mine = shell('mine', 'tab-1', { start: '2026-12-16T12:00:03.000+00:00' });

    expect(findOrphanedShells([mine], tabs, LOADED)).toEqual([]);
  });

  it('count a shell that is still starting, and not one that already ended', async () => {
    const { findOrphanedShells } = await fresh();
    const processes = [
      shell('starting', 'tab-1', { status: 'starting' }),
      shell('exited', 'tab-1', { status: 'exited' }),
      shell('killed', 'tab-2', { status: 'killed' }),
    ];

    expect(findOrphanedShells(processes, tabs, LOADED).map((p) => p.id)).toEqual(['starting']);
  });

  it('leave alone what is not a restored tab shell, such as a script terminal', async () => {
    const { findOrphanedShells } = await fresh();
    const processes = [shell('script', 'generated-id'), shell('old', 'tab-2')];

    expect(findOrphanedShells(processes, tabs, LOADED).map((p) => p.id)).toEqual(['old']);
  });

  it('are not guessed from a start time that cannot be read', async () => {
    const { findOrphanedShells } = await fresh();

    expect(findOrphanedShells([shell('odd', 'tab-1', { start: 'unknown' })], tabs, LOADED)).toEqual(
      []
    );
  });
});

describe('ending the shells an earlier page left behind', () => {
  const tabs = new Set(['tab-1']);

  it('ends each one, and only those', async () => {
    const { sweepOrphanedShells } = await fresh();
    request.mockResolvedValue([
      shell('old-a', 'tab-1'),
      shell('old-b', 'tab-1'),
      shell('mine', 'tab-1', { start: '2026-12-16T12:00:02.000+00:00' }),
      shell('other', 'tab-9'),
    ]);

    const result = await sweepOrphanedShells(tabs, LOADED);

    expect(request).toHaveBeenCalledWith('get_terminal_processes');
    expect(killProcess.mock.calls.map((c) => c[0])).toEqual(['old-a', 'old-b']);
    expect(result).toEqual({ ended: 2, failed: [] });
  });

  it('does not even ask the backend when there are no tabs to restore', async () => {
    const { sweepOrphanedShells } = await fresh();

    const result = await sweepOrphanedShells(new Set(), LOADED);

    expect(request).not.toHaveBeenCalled();
    expect(result).toEqual({ ended: 0, failed: [] });
  });

  it('goes on with the others when one cannot be ended, and reports which', async () => {
    const { sweepOrphanedShells } = await fresh();
    request.mockImplementation(async (command: string) =>
      command === 'get_terminal_processes'
        ? [shell('stuck', 'tab-1'), shell('fine', 'tab-1')]
        : shell('stuck', 'tab-1')
    );
    killProcess.mockImplementation(async (id: string) => {
      if (id === 'stuck') throw new Error('access denied');
    });

    const result = await sweepOrphanedShells(tabs, LOADED);

    expect(killProcess).toHaveBeenCalledTimes(2);
    expect(result.ended).toBe(1);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].processId).toBe('stuck');
  });

  describe('a shell that exits after it was listed and before it is killed', () => {
    const killFails = () =>
      killProcess.mockRejectedValue(
        new Error('Failed to kill process: Access is denied. (os error 5)')
      );

    it('is ended, not a failure, when the backend says it is no longer running', async () => {
      const { sweepOrphanedShells } = await fresh();
      request.mockImplementation(async (command: string) =>
        command === 'get_terminal_processes'
          ? [shell('gone', 'tab-1')]
          : shell('gone', 'tab-1', { status: 'exited' })
      );
      killFails();

      expect(await sweepOrphanedShells(tabs, LOADED)).toEqual({ ended: 1, failed: [] });
    });

    it('is ended when the backend no longer knows it', async () => {
      const { sweepOrphanedShells } = await fresh();
      request.mockImplementation(async (command: string) =>
        command === 'get_terminal_processes' ? [shell('gone', 'tab-1')] : null
      );
      killFails();

      expect(await sweepOrphanedShells(tabs, LOADED)).toEqual({ ended: 1, failed: [] });
    });

    it('is still a failure when the backend says it is running', async () => {
      const { sweepOrphanedShells } = await fresh();
      request.mockImplementation(async (command: string) =>
        command === 'get_terminal_processes' ? [shell('alive', 'tab-1')] : shell('alive', 'tab-1')
      );
      killFails();

      const result = await sweepOrphanedShells(tabs, LOADED);

      expect(result.ended).toBe(0);
      expect(result.failed.map((f) => f.processId)).toEqual(['alive']);
    });

    it('is still a failure when the backend cannot be asked either', async () => {
      const { sweepOrphanedShells } = await fresh();
      request.mockImplementation(async (command: string) => {
        if (command === 'get_terminal_processes') return [shell('alive', 'tab-1')];
        throw new Error('backend down');
      });
      killFails();

      expect((await sweepOrphanedShells(tabs, LOADED)).failed).toHaveLength(1);
    });
  });
});

/**
 * Two pages of one browser profile (dev:web in two browser tabs) share the stored tab ids: the
 * second must not end what the first is using, and a reload must still end what it left.
 */
describe('another page of the same profile', () => {
  it('is not there for the first page, nor on a profile with no Web Locks', async () => {
    const { anotherPageIsOpen } = await fresh();

    expect(await anotherPageIsOpen(profile().page().locks)).toBe(false);
    vi.resetModules();
    const again = await import('./orphanedShells');
    expect(await again.anotherPageIsOpen(null)).toBe(false);
  });

  it('is seen by a page that loads while it is open', async () => {
    const browser = profile();
    const first = await fresh();
    await first.anotherPageIsOpen(browser.page().locks);

    const second = await fresh();
    expect(await second.anotherPageIsOpen(browser.page().locks)).toBe(true);
  });

  it('is not counted twice when the same page looks again', async () => {
    const { anotherPageIsOpen } = await fresh();
    const { locks } = profile().page();

    expect(await anotherPageIsOpen(locks)).toBe(false);
    expect(await anotherPageIsOpen(locks)).toBe(false);
    expect(locks.request).toHaveBeenCalledTimes(1);
  });

  it('is gone once the page was closed, as the old page of a reload is', async () => {
    const browser = profile();
    const old = browser.page();
    await (await fresh()).anotherPageIsOpen(old.locks);
    old.close();

    expect(await (await fresh()).anotherPageIsOpen(browser.page().locks)).toBe(false);
  });

  it('stops the sweep: its shells are left running and nothing is shown', async () => {
    const browser = profile();
    await (await fresh()).anotherPageIsOpen(browser.page().locks);
    const second = await fresh();
    second.terminalActions.createTab({
      title: 'Terminal 1',
      type: 'terminal',
      workingDirectory: 'D:/work',
      shell: 'powershell.exe',
    });
    request.mockResolvedValue([]);

    await second.reapOrphanedShells({ pageLoadedAt: LOADED, locks: browser.page().locks });

    expect(request).not.toHaveBeenCalled();
    expect(killProcess).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('does not stop the sweep of a page that replaced the one that was closed', async () => {
    const browser = profile();
    const old = browser.page();
    await (await fresh()).anotherPageIsOpen(old.locks);
    old.close();
    const replacement = await fresh();
    const tabId = replacement.terminalActions.createTab({
      title: 'Terminal 1',
      type: 'terminal',
      workingDirectory: 'D:/work',
      shell: 'powershell.exe',
    });
    request.mockResolvedValue([shell('old', tabId)]);

    await replacement.reapOrphanedShells({ pageLoadedAt: LOADED, locks: browser.page().locks });

    expect(killProcess).toHaveBeenCalledWith('old');
  });
});

describe('the sweep at app start', () => {
  function restoredTab(
    terminalActions: Awaited<ReturnType<typeof fresh>>['terminalActions'],
    shellName = 'powershell.exe'
  ) {
    return terminalActions.createTab({
      title: 'Terminal 1',
      type: 'terminal',
      workingDirectory: 'D:/work',
      shell: shellName,
    });
  }

  it('ends the old shell of a restored tab', async () => {
    const { reapOrphanedShells, terminalActions } = await fresh();
    const tabId = restoredTab(terminalActions);
    request.mockResolvedValue([shell('old', tabId)]);

    await reapOrphanedShells({ pageLoadedAt: LOADED, locks: null });

    expect(killProcess).toHaveBeenCalledWith('old');
    expect(toastError).not.toHaveBeenCalled();
  });

  it('still ends the shell of a tab that mounting a terminal dropped as stale', async () => {
    const { reapOrphanedShells, rememberRestoredTabs, terminalActions, terminalStore } =
      await fresh();
    const tabId = restoredTab(terminalActions);
    request.mockResolvedValue([shell('old', tabId)]);

    // The page is loaded with the tab; a child's mount (`cleanupStaleData`) then drops it.
    rememberRestoredTabs();
    terminalActions.updateTab(tabId, { createdAt: new Date(Date.now() - 48 * 3600 * 1000) });
    terminalActions.cleanupStaleData();
    expect(get(terminalStore).tabs).toEqual([]);

    await reapOrphanedShells({ pageLoadedAt: LOADED, locks: null });

    expect(killProcess).toHaveBeenCalledWith('old');
  });

  it('keeps the tabs the page was loaded with, not the ones it made since', async () => {
    const { reapOrphanedShells, rememberRestoredTabs, terminalActions } = await fresh();
    const restored = restoredTab(terminalActions);
    rememberRestoredTabs();
    const created = restoredTab(terminalActions);
    request.mockResolvedValue([shell('restored-shell', restored), shell('created-shell', created)]);

    await reapOrphanedShells({ pageLoadedAt: LOADED, locks: null });

    expect(killProcess.mock.calls.map((c) => c[0])).toEqual(['restored-shell']);
  });

  it('shows it when the backend cannot be asked, rather than leaving the shells unmentioned', async () => {
    const { reapOrphanedShells, terminalActions } = await fresh();
    restoredTab(terminalActions);
    request.mockRejectedValue(new Error('backend down'));

    await reapOrphanedShells({ pageLoadedAt: LOADED, locks: null });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][1]).toBe('backend down');
  });

  it('shows it when a shell cannot be ended', async () => {
    const { reapOrphanedShells, terminalActions } = await fresh();
    const tabId = restoredTab(terminalActions);
    request.mockImplementation(async (command: string) =>
      command === 'get_terminal_processes' ? [shell('stuck', tabId)] : shell('stuck', tabId)
    );
    killProcess.mockRejectedValue('access denied');

    await reapOrphanedShells({ pageLoadedAt: LOADED, locks: null });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][1]).toBe('access denied');
  });
});
