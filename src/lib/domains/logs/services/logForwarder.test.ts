import { describe, expect, it } from 'vitest';
import { consoleText, describe as describeValue } from './logForwarder';

describe('consoleText', () => {
  it('drops %c styling and zero-width spaces', () => {
    expect(
      consoleText([
        '%c[svelte] stale\n%cin src/​lib/​x.ts',
        'font-weight: bold',
        'font-weight: normal',
        42,
      ])
    ).toBe('[svelte] stale\nin src/lib/x.ts 42');
  });

  it('joins ordinary arguments', () => {
    expect(consoleText(['failed:', { code: 1 }])).toBe('failed: {"code":1}');
  });
});

describe('describe', () => {
  it('keeps an error name, message and stack, also inside an object', () => {
    const error = new TypeError('nope');
    expect(describeValue(error)).toContain('TypeError: nope');
    expect(describeValue({ error })).toContain('TypeError: nope');
  });

  it('does not throw on a cycle', () => {
    const loop: { self?: unknown } = {};
    loop.self = loop;
    expect(describeValue(loop)).toBe('[object Object]');
  });
});
