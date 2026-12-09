import { describe, expect, it } from 'vitest';
import { getHistoryStatus, getHistoryStatusKind } from './historyStatus';

/**
 * QA-337. A command that was running when its shell went away never gets an exit code. Its row
 * was left on the hourglass, and its details said "Running", for good. A row with no exit code
 * says only what is known about why.
 */
describe('a history row with no exit code', () => {
  it('is running while it is still waiting for the shell to report it', () => {
    expect(getHistoryStatusKind({ running: true })).toBe('running');
    expect(getHistoryStatus({ running: true })).toMatchObject({ icon: '⏳', label: 'Running' });
  });

  it('has ended without a result when its shell process ended before it reported', () => {
    const status = getHistoryStatus({ running: false, endedBy: 'process-exit' });

    expect(status.kind).toBe('ended');
    expect(status.icon).not.toBe('⏳');
    expect(status.label).toBe('Ended without a result');
    expect(status.detail).toBe(
      'The shell was closed before it reported how this command finished.'
    );
  });

  it('has finished, with no exit code reported, when the shell itself reported its end', () => {
    const status = getHistoryStatus({ running: false, endedBy: 'shell-report' });

    expect(status.kind).toBe('finished');
    expect(status.label).toBe('Finished — no exit code reported');
    // The shell was not closed, and nothing says the command succeeded.
    expect(status.detail).not.toMatch(/closed/i);
    expect(status.color).not.toBe('text-status-success');
    expect(status.icon).not.toBe('✅');
  });

  it('is unknown when nothing says how it ended, like a row stored by an earlier run', () => {
    const status = getHistoryStatus({});

    expect(status.kind).toBe('unknown');
    expect(status.detail).toBe('No exit code was recorded for this command.');
    expect(status.detail).not.toMatch(/closed/i);
    expect(getHistoryStatusKind({ running: undefined, exitCode: undefined })).toBe('unknown');
    expect(getHistoryStatusKind({ running: false })).toBe('unknown');
  });

  it('never says running once it is not, and never says the shell closed unless it knows', () => {
    for (const row of [{ running: false }, { endedBy: 'shell-report' as const }]) {
      const status = getHistoryStatus(row);
      expect(`${status.label} ${status.detail}`).not.toMatch(/running|closed/i);
    }
  });

  it('is not the warning colour, which belongs to a command still running', () => {
    expect(getHistoryStatus({ running: true }).color).toBe('text-status-warning');
    for (const endedBy of [undefined, 'process-exit', 'shell-report'] as const) {
      expect(getHistoryStatus({ running: false, endedBy }).color).not.toBe('text-status-warning');
    }
  });
});

describe('a history row with an exit code', () => {
  it('succeeded on 0', () => {
    expect(getHistoryStatus({ exitCode: 0 })).toMatchObject({
      kind: 'success',
      icon: '✅',
      label: 'Success',
    });
  });

  it('failed on any other code, and says which', () => {
    expect(getHistoryStatus({ exitCode: 2 })).toMatchObject({
      kind: 'failed',
      icon: '❌',
      label: 'Failed (2)',
    });
    expect(getHistoryStatus({ exitCode: -1073741510 }).label).toBe('Failed (-1073741510)');
  });
});

describe('which reading wins when a row says more than one thing', () => {
  it('is intercepted before anything else', () => {
    expect(
      getHistoryStatusKind({
        intercepted: true,
        exitCode: 1,
        running: true,
        endedBy: 'process-exit',
      })
    ).toBe('intercepted');
    expect(getHistoryStatusKind({ intercepted: true })).toBe('intercepted');
  });

  it('is the exit code before running or how it ended', () => {
    expect(getHistoryStatusKind({ exitCode: 0, running: true })).toBe('success');
    expect(getHistoryStatusKind({ exitCode: 1, running: true })).toBe('failed');
    expect(getHistoryStatusKind({ exitCode: 0, endedBy: 'process-exit' })).toBe('success');
    expect(getHistoryStatusKind({ exitCode: 3, endedBy: 'shell-report' })).toBe('failed');
  });

  it('is running before how it ended', () => {
    expect(getHistoryStatusKind({ running: true, endedBy: 'process-exit' })).toBe('running');
  });
});
