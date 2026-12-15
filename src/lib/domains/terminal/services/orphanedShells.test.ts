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

import { findOrphanedShells, reapOrphanedShells, sweepOrphanedShells } from './orphanedShells';
import { terminalActions } from '../stores/terminalStore';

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

beforeEach(() => {
  request.mockReset();
  killProcess.mockReset();
  killProcess.mockResolvedValue(undefined);
  toastError.mockReset();
  terminalActions.clearAll();
});

/** QA-311. A reload skips every teardown: each one left the tab's old PowerShell running. */
describe('the shells an earlier page left behind', () => {
  const tabs = new Set(['tab-1', 'tab-2']);

  it('are the live shells of the restored tabs that started before this page loaded', () => {
    const old = shell('old', 'tab-1');

    expect(findOrphanedShells([old], tabs, LOADED)).toEqual([old]);
  });

  it('do not include the shell this page started, even one started a moment ago', () => {
    const mine = shell('mine', 'tab-1', { start: '2026-12-16T12:00:03.000+00:00' });

    expect(findOrphanedShells([mine], tabs, LOADED)).toEqual([]);
  });

  it('count a shell that is still starting, and not one that already ended', () => {
    const processes = [
      shell('starting', 'tab-1', { status: 'starting' }),
      shell('exited', 'tab-1', { status: 'exited' }),
      shell('killed', 'tab-2', { status: 'killed' }),
    ];

    expect(findOrphanedShells(processes, tabs, LOADED).map((p) => p.id)).toEqual(['starting']);
  });

  it('leave alone what is not a restored tab shell, such as a script terminal', () => {
    const processes = [shell('script', 'generated-id'), shell('old', 'tab-2')];

    expect(findOrphanedShells(processes, tabs, LOADED).map((p) => p.id)).toEqual(['old']);
  });

  it('are not guessed from a start time that cannot be read', () => {
    expect(findOrphanedShells([shell('odd', 'tab-1', { start: 'unknown' })], tabs, LOADED)).toEqual(
      []
    );
  });
});

describe('ending the shells an earlier page left behind', () => {
  const tabs = new Set(['tab-1']);

  it('ends each one, and only those', async () => {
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
    const result = await sweepOrphanedShells(new Set(), LOADED);

    expect(request).not.toHaveBeenCalled();
    expect(result).toEqual({ ended: 0, failed: [] });
  });

  it('goes on with the others when one cannot be ended, and reports which', async () => {
    request.mockResolvedValue([shell('stuck', 'tab-1'), shell('fine', 'tab-1')]);
    killProcess.mockImplementation(async (id: string) => {
      if (id === 'stuck') throw new Error('access denied');
    });

    const result = await sweepOrphanedShells(tabs, LOADED);

    expect(killProcess).toHaveBeenCalledTimes(2);
    expect(result.ended).toBe(1);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].processId).toBe('stuck');
  });
});

describe('the sweep at app start', () => {
  /** The tabs the page restored from storage, and the shell each left behind. */
  function restoredTab(shellName = 'powershell.exe') {
    return terminalActions.createTab({
      title: 'Terminal 1',
      type: 'terminal',
      workingDirectory: 'D:/work',
      shell: shellName,
    });
  }

  it('ends the old shell of a restored tab', async () => {
    const tabId = restoredTab();
    request.mockResolvedValue([shell('old', tabId)]);

    await reapOrphanedShells(LOADED);

    expect(killProcess).toHaveBeenCalledWith('old');
    expect(toastError).not.toHaveBeenCalled();
  });

  it('shows it when the backend cannot be asked, rather than leaving the shells unmentioned', async () => {
    restoredTab();
    request.mockRejectedValue(new Error('backend down'));

    await reapOrphanedShells(LOADED);

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][1]).toBe('backend down');
  });

  it('shows it when a shell cannot be ended', async () => {
    const tabId = restoredTab();
    request.mockResolvedValue([shell('stuck', tabId)]);
    killProcess.mockRejectedValue('access denied');

    await reapOrphanedShells(LOADED);

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][1]).toBe('access denied');
  });
});
