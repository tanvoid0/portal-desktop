import { describe, expect, it } from 'vitest';
import type { RateLimitWindow } from '$lib/domains/threads/generated';
import {
  activeLimits,
  contextUsageOf,
  formatResetIn,
  formatThinkingLine,
  limitLabel,
  limitName,
  limitsDetail,
  limitsSummary,
  limitsToneClass,
} from './threadUsage';

const NOW = 1_796_900_000;
const win = (name: string, utilization: number, resets_at: number | null): RateLimitWindow => ({
  name,
  utilization,
  resets_at,
  status: 'allowed',
});
// As the CLI reported them: the 5h window resets in about 3 hours, the 7d one in 3 days.
const FIVE = win('five_hour', 0.08, NOW + 3 * 3_600 + 600);
const SEVEN = win('seven_day', 0.69, NOW + 3 * 86_400);

describe('contextUsageOf', () => {
  it('builds the ring input from the last turn', () => {
    expect(contextUsageOf({ context_tokens: 46_000, context_window: 1_000_000 })).toEqual({
      context_window: 1_000_000,
      total_estimated: 46_000,
      percent_used: 4.6,
      prompt_budget: 1_000_000,
      reserved_output: 0,
      categories: {},
    });
  });

  it('is null until the provider names both the context and the window', () => {
    expect(contextUsageOf({ context_tokens: 0, context_window: 1_000_000 })).toBeNull();
    expect(contextUsageOf({ context_tokens: 46_000, context_window: null })).toBeNull();
    expect(contextUsageOf({ context_tokens: 46_000, context_window: 0 })).toBeNull();
  });

  it('may pass 100 when the context overran the window; the ring clamps it', () => {
    expect(contextUsageOf({ context_tokens: 1_200, context_window: 1_000 })?.percent_used).toBe(
      120
    );
  });
});

describe('formatThinkingLine', () => {
  it('names the tokens of the turn', () => {
    expect(formatThinkingLine(29)).toBe('Thought · 29 tokens');
    expect(formatThinkingLine(1)).toBe('Thought · 1 token');
    expect(formatThinkingLine(1_234)).toBe('Thought · 1.2k tokens');
  });

  it('is hidden when the model did not think', () => {
    expect(formatThinkingLine(0)).toBeNull();
    expect(formatThinkingLine(-3)).toBeNull();
    expect(formatThinkingLine(Number.NaN)).toBeNull();
  });
});

describe('plan limits', () => {
  it('shortens the names it knows and spells out the rest', () => {
    expect(limitName('five_hour')).toBe('5h');
    expect(limitName('seven_day')).toBe('7d');
    expect(limitName('seven_day_opus')).toBe('seven day opus');
  });

  it('reads the time left in its largest unit, rounded down', () => {
    expect(formatResetIn(NOW + 3 * 3_600 + 600, NOW)).toBe('3h');
    expect(formatResetIn(NOW + 45 * 60, NOW)).toBe('45m');
    expect(formatResetIn(NOW + 20, NOW)).toBe('1m');
    expect(formatResetIn(NOW + 2 * 86_400 + 5, NOW)).toBe('2d');
  });

  it('labels a window, with its reset only when it is under a day off', () => {
    expect(limitLabel(FIVE, NOW)).toBe('5h 8% · resets in 3h');
    expect(limitLabel(SEVEN, NOW)).toBe('7d 69%');
    expect(limitLabel(win('five_hour', 0.5, null), NOW)).toBe('5h 50%');
  });

  it('keeps a reading between 0 and 100', () => {
    expect(limitLabel(win('five_hour', 1.4, null), NOW)).toBe('5h 100%');
    expect(limitLabel(win('five_hour', -0.2, null), NOW)).toBe('5h 0%');
  });

  it('drops a window that has reset since it was reported', () => {
    const old = win('five_hour', 0.9, NOW - 1);
    expect(activeLimits([old, SEVEN], NOW)).toEqual([SEVEN]);
    expect(limitsSummary([old], NOW)).toBeNull();
    expect(limitsSummary([], NOW)).toBeNull();
  });

  it('sums the windows up for the chip and lists them for its tooltip', () => {
    expect(limitsSummary([FIVE, SEVEN], NOW)).toBe('5h 8% · 7d 69%');
    expect(limitsDetail([FIVE, SEVEN], NOW)).toBe('5h 8% · resets in 3h\n7d 69%');
  });

  it('turns amber and then red as the worst window fills', () => {
    expect(limitsToneClass([FIVE, SEVEN], NOW)).toBe('text-muted-foreground');
    expect(limitsToneClass([FIVE, win('seven_day', 0.75, NOW + 100)], NOW)).toBe('text-amber-500');
    expect(limitsToneClass([win('five_hour', 0.9, NOW + 100)], NOW)).toBe('text-destructive');
    expect(limitsToneClass([], NOW)).toBe('text-muted-foreground');
  });
});
