import { describe, expect, it } from 'vitest';
import { isSupersededRun } from './supersededRun';
import type { RunSummary } from './types';

function run(id: string, over: Partial<RunSummary> = {}): RunSummary {
  return {
    id,
    kind: 'action',
    title: 'npm run test',
    workingDirectory: 'D:/shop',
    status: 'success',
    startedAt: '2026-12-09T10:00:00Z',
    triggeredBy: 'user',
    ...over,
  };
}

const LATER = { startedAt: '2026-12-09T10:05:00Z' };

describe('isSupersededRun', () => {
  const failed = run('f', { status: 'failed' });

  it('is true once a later run of the same command in the same folder succeeded', () => {
    expect(isSupersededRun('f', [failed, run('ok', LATER)])).toBe(true);
  });

  it('is false while nothing newer passed', () => {
    expect(isSupersededRun('f', [failed])).toBe(false);
    // An older success, a newer failure, a newer run still going.
    expect(
      isSupersededRun('f', [
        failed,
        run('old', { startedAt: '2026-12-09T09:00:00Z' }),
        run('again', { status: 'failed', ...LATER }),
        run('now', { status: 'running', startedAt: '2026-12-09T10:06:00Z' }),
      ])
    ).toBe(false);
  });

  it('only counts the same command in the same folder', () => {
    expect(isSupersededRun('f', [failed, run('b', { ...LATER, title: 'npm run build' })])).toBe(
      false
    );
    expect(
      isSupersededRun('f', [failed, run('o', { ...LATER, workingDirectory: 'D:/other' })])
    ).toBe(false);
    expect(isSupersededRun('f', [failed, run('p', { ...LATER, kind: 'pipeline' })])).toBe(false);
  });

  it('reads a Windows folder written another way as the same one, a POSIX one by case', () => {
    const backslashes = run('ok', { ...LATER, workingDirectory: 'd:\\Shop\\' });
    expect(isSupersededRun('f', [failed, backslashes])).toBe(true);

    const posix = run('p', { status: 'failed', workingDirectory: '/home/me/Shop' });
    const other = run('q', { ...LATER, workingDirectory: '/home/me/shop' });
    expect(isSupersededRun('p', [posix, other])).toBe(false);
  });

  it('is false when the failed run is not in the list', () => {
    expect(isSupersededRun('gone', [run('ok', LATER)])).toBe(false);
  });
});
