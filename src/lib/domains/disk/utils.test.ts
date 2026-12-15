import { describe, expect, it } from 'vitest';
import type { ProcessLoad } from './generated';
import {
  devKindLabel,
  pressureBarClass,
  pressureClass,
  pressureTextClass,
  topProcesses,
  usedPct,
} from './utils';

const MB = 1024 * 1024;
const proc = (name: string, cpuPercent: number, memoryMb: number): ProcessLoad => ({
  name,
  cpuPercent,
  memoryBytes: memoryMb * MB,
});

describe('topProcesses', () => {
  // What the backend sends: the CPU leaders and the memory leaders together.
  const rows = [
    proc('busy-small', 40, 17),
    proc('busy-big', 30, 800),
    proc('idle-hog', 0, 9000),
    proc('idle-big', 0, 2000),
    proc('quiet', 1, 50),
    proc('steady', 1, 400),
    proc('mid', 5, 300),
  ];

  it('ranks by CPU, the larger memory breaking a tie', () => {
    expect(topProcesses(rows, 'cpu', 4).map((p) => p.name)).toEqual([
      'busy-small',
      'busy-big',
      'mid',
      'steady',
    ]);
  });

  it('ranks by memory, so the biggest user leads even when it is idle', () => {
    expect(topProcesses(rows, 'memory', 3).map((p) => p.name)).toEqual([
      'idle-hog',
      'idle-big',
      'busy-big',
    ]);
  });

  it('keeps five rows by default and leaves its input alone', () => {
    const before = rows.map((p) => p.name);
    expect(topProcesses(rows, 'memory')).toHaveLength(5);
    expect(rows.map((p) => p.name)).toEqual(before);
    expect(topProcesses([], 'cpu')).toEqual([]);
  });
});

describe('pressureBarClass', () => {
  it('is the CPU colour until 75, then amber, then red from 90', () => {
    expect(pressureBarClass(74.9)).toBe('bg-primary');
    expect(pressureBarClass(75)).toBe('bg-status-warning');
    expect(pressureBarClass(90)).toBe('bg-status-error');
  });
});

describe('pressureTextClass', () => {
  it('steps from green to amber at 75 and red at 90', () => {
    expect(pressureTextClass(74.9)).toBe('text-status-success');
    expect(pressureTextClass(75)).toBe('text-status-warning');
    expect(pressureTextClass(89.9)).toBe('text-status-warning');
    expect(pressureTextClass(90)).toBe('text-status-error');
  });
});

describe('usedPct', () => {
  it('is the used share of the total', () => {
    expect(usedPct(50, 200)).toBe(25);
    expect(usedPct(200, 200)).toBe(100);
  });

  it('is 0, never NaN, for an empty or unreadable total', () => {
    expect(usedPct(0, 0)).toBe(0);
    expect(usedPct(10, 0)).toBe(0);
    expect(usedPct(10, Number.NaN)).toBe(0);
    expect(usedPct(Number.NaN, 100)).toBe(0);
  });

  it('clamps into 0-100', () => {
    expect(usedPct(300, 200)).toBe(100);
    expect(usedPct(-5, 200)).toBe(0);
  });
});

describe('pressureClass', () => {
  it('steps from default to amber at 75 and red at 90', () => {
    expect(pressureClass(74.9)).toBe('');
    expect(pressureClass(75)).toContain('bg-status-warning');
    expect(pressureClass(89.9)).toContain('bg-status-warning');
    expect(pressureClass(90)).toContain('bg-status-error');
    expect(pressureClass(100)).toContain('bg-status-error');
  });
});

describe('devKindLabel', () => {
  it('names the new cleaner kinds and falls back to the kind with spaces', () => {
    expect(devKindLabel('worktree-kept')).toBe('kept');
    expect(devKindLabel('vm-disk-compact')).toBe('compact disk');
    expect(devKindLabel('stopped-container')).toBe('stopped container');
    expect(devKindLabel('worktree')).toBe('worktree');
  });
});
