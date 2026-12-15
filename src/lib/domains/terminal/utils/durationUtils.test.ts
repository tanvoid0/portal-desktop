import { describe, expect, it } from 'vitest';
import { calculateAverageDuration, formatDuration } from './durationUtils';

/**
 * QA-310. The History panel's Avg badge printed the raw mean ("158.66666666666666ms"), which
 * was wide enough to wrap the panel title and push Clear off the edge.
 */
describe('formatDuration', () => {
  it('rounds a sub-second float to whole milliseconds', () => {
    expect(formatDuration(158.66666666666666)).toBe('159ms');
    expect(formatDuration(136.26315789473685)).toBe('136ms');
    expect(formatDuration(74.8)).toBe('75ms');
  });

  it('prints whole milliseconds as they are', () => {
    expect(formatDuration(0)).toBe('0ms');
    expect(formatDuration(200)).toBe('200ms');
    expect(formatDuration(999)).toBe('999ms');
  });

  it('never prints 1000ms: a value that rounds up to a second is a second', () => {
    expect(formatDuration(999.4)).toBe('999ms');
    expect(formatDuration(999.6)).toBe('1.0s');
  });

  it('keeps one decimal of seconds from a second up to a minute', () => {
    expect(formatDuration(1000)).toBe('1.0s');
    expect(formatDuration(1234)).toBe('1.2s');
    expect(formatDuration(59000)).toBe('59.0s');
  });

  it('switches to minutes and hours', () => {
    expect(formatDuration(61000)).toBe('1m 1s');
    expect(formatDuration(3_600_000)).toBe('1h 0m');
    expect(formatDuration(3_725_000)).toBe('1h 2m');
  });

  it('never prints 60.0s: a value that rounds up to a minute is a minute', () => {
    expect(formatDuration(59940)).toBe('59.9s');
    expect(formatDuration(59949)).toBe('59.9s');
    expect(formatDuration(59950)).toBe('1m 0s');
    expect(formatDuration(59999)).toBe('1m 0s');
    expect(formatDuration(59999.9)).toBe('1m 0s');
    expect(formatDuration(60000)).toBe('1m 0s');
  });

  it('keeps the minute and hour boundaries whole', () => {
    expect(formatDuration(119_999)).toBe('1m 59s');
    expect(formatDuration(120_000)).toBe('2m 0s');
    expect(formatDuration(3_599_999)).toBe('59m 59s');
    expect(formatDuration(3_599_999.9)).toBe('59m 59s');
  });

  it('never prints a long fraction, whatever the input', () => {
    for (const ms of [158.66666666666666, 136.26315789473685, 74.8, 999.6, 1234.5678, 61000.9]) {
      expect(formatDuration(ms)).not.toMatch(/\d\.\d{2,}/);
    }
  });
});

describe('calculateAverageDuration', () => {
  it('averages only the entries that have a duration, and the mean formats cleanly', () => {
    const average = calculateAverageDuration([
      { duration: 100 },
      { duration: 200 },
      { duration: 176 },
      {},
    ]);

    expect(average).toBeCloseTo(158.666, 2);
    expect(formatDuration(average)).toBe('159ms');
  });

  it('is 0 with nothing to average', () => {
    expect(calculateAverageDuration([])).toBe(0);
    expect(calculateAverageDuration([{}, { duration: 0 }])).toBe(0);
  });
});
