import { describe, expect, it } from 'vitest';
import { isStoppedRun, runDisplayStatus, runStatusWord } from './runStatus';

describe('runDisplayStatus', () => {
  it('reads a user Stop as stopped, with or without the backend note', () => {
    expect(runDisplayStatus({ status: 'cancelled' })).toBe('stopped');
    expect(runDisplayStatus({ status: 'cancelled', error: null })).toBe('stopped');
    expect(runDisplayStatus({ status: 'cancelled', error: 'Stopped by user' })).toBe('stopped');
  });

  it('keeps cancelled for a run that ended with a reason of its own', () => {
    const run = {
      status: 'cancelled',
      error: 'Not tracked by this Portal session — marked stopped',
    };
    expect(isStoppedRun(run)).toBe(false);
    expect(runDisplayStatus(run)).toBe('cancelled');
  });

  it('leaves every other status alone', () => {
    for (const status of ['running', 'success', 'failed', 'pending', 'queued', 'skipped']) {
      expect(runDisplayStatus({ status, error: 'Stopped by user' })).toBe(status);
    }
  });
});

describe('runStatusWord', () => {
  it('turns success into a verb for a sentence', () => {
    expect(runStatusWord({ status: 'success' })).toBe('succeeded');
    expect(runStatusWord({ status: 'cancelled' })).toBe('stopped');
    expect(runStatusWord({ status: 'failed' })).toBe('failed');
  });
});
