import { describe, expect, it } from 'vitest';
import type { LearnedPattern } from '$lib/domains/learning';
import { describePattern, patternGroup } from './describe';
import { PAGE_SIZE, filterPatternRows, type PatternRow } from './list';

// QA-339: 134 stored items, and the Learned list only held the first 100 of them, so the
// oldest could not be found by search or the kind filter and so could not be forgotten.

function command(id: number, text: string): LearnedPattern {
  return {
    id,
    pattern_type: 'command',
    pattern_data: { command: text },
    context: null,
    frequency: 1,
    last_used: null,
    success_rate: 1,
    created_at: '2026-12-01T00:00:00Z',
  };
}

function setup(id: number): LearnedPattern {
  return {
    id,
    pattern_type: 'config',
    pattern_data: { field: 'start_command', value: `npm run dev-${id}` },
    context: 'pm_npm',
    frequency: 1,
    last_used: null,
    success_rate: 1,
    created_at: '2026-12-01T00:00:00Z',
  };
}

function toRows(patterns: LearnedPattern[]): PatternRow[] {
  return patterns.map((pattern) => ({
    pattern,
    group: patternGroup(pattern),
    view: describePattern(pattern),
  }));
}

// 130 commands (the oldest, `exit`, sorts last) and 4 project-setup items: 134 in all.
const stored = [
  ...Array.from({ length: 129 }, (_, i) => command(i + 1, `command-${i + 1}`)),
  command(130, 'exit'),
  ...[131, 132, 133, 134].map(setup),
];
const rows = toRows(stored);

describe('filterPatternRows', () => {
  it('has more stored items than one page holds', () => {
    expect(rows.length).toBeGreaterThan(PAGE_SIZE);
    expect(rows.length).toBeGreaterThan(100);
  });

  it('finds an item that sits past the first 100 rows', () => {
    const found = filterPatternRows(rows, 'all', 'exit');
    expect(found.map((r) => r.pattern.id)).toEqual([130]);
  });

  it('finds an item that sits past the first page', () => {
    const found = filterPatternRows(rows, 'all', 'command-120');
    expect(found.map((r) => r.pattern.id)).toEqual([120]);
  });

  it('lists every item of a kind, not just the first page', () => {
    const found = filterPatternRows(rows, 'command', '');
    expect(found).toHaveLength(130);
    expect(found.at(-1)?.pattern.id).toBe(130);
  });

  it('combines the kind and the search', () => {
    expect(filterPatternRows(rows, 'config', 'dev-134').map((r) => r.pattern.id)).toEqual([134]);
    expect(filterPatternRows(rows, 'command', 'dev-134')).toEqual([]);
  });

  it('keeps every row when there is no filter', () => {
    expect(filterPatternRows(rows, 'all', '   ')).toHaveLength(134);
  });

  it('ignores case in the search', () => {
    expect(filterPatternRows(rows, 'all', 'EXIT').map((r) => r.pattern.id)).toEqual([130]);
  });
});
