import { describe, expect, it } from 'vitest';
import { lastFinishedRun } from './lastRun';
import type { RunSummary } from './types';

const run = (id: string, extra: Partial<RunSummary> = {}): RunSummary => ({
  id,
  kind: 'action',
  title: 'npm run dev',
  workingDirectory: 'C:\\code\\app',
  status: 'cancelled',
  startedAt: '2026-12-04T10:00:00Z',
  finishedAt: '2026-12-04T10:01:01Z',
  triggeredBy: 'user',
  ...extra,
});

const dev = new Set(['npm run dev']);

describe('lastFinishedRun', () => {
  it('picks the newest finished run of the command in the folder', () => {
    const runs = [run('new'), run('old', { status: 'success' })];
    expect(lastFinishedRun(runs, dev, 'c:/code/app/')?.id).toBe('new');
  });

  it('skips a run still going, other folders and other commands', () => {
    const runs = [
      run('live', { status: 'running', finishedAt: null }),
      run('elsewhere', { workingDirectory: 'C:\\code\\other' }),
      run('other-cmd', { title: 'npm test' }),
      run('pipeline', { kind: 'pipeline' }),
      run('mine'),
    ];
    expect(lastFinishedRun(runs, dev, 'C:\\code\\app')?.id).toBe('mine');
  });

  it('skips a queued run even when it carries a finish time', () => {
    const runs = [run('queued', { status: 'queued' }), run('older', { status: 'success' })];
    expect(lastFinishedRun(runs, dev, 'C:\\code\\app')?.id).toBe('older');
  });

  it('skips a run that has no finish time, whatever its status', () => {
    const runs = [run('no-end', { status: 'success', finishedAt: null }), run('ended')];
    expect(lastFinishedRun(runs, dev, 'C:\\code\\app')?.id).toBe('ended');
  });

  it('is undefined when the command never ran', () => {
    expect(
      lastFinishedRun([run('a', { title: 'npm test' })], dev, 'C:\\code\\app')
    ).toBeUndefined();
  });
});
