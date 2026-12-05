import { describe, expect, it } from 'vitest';
import type { CommandHistoryEntry } from '../stores/commandHistoryStore';
import {
  MAX_PERSISTED_OUTPUT,
  PERSISTED_TRUNCATION_NOTICE,
  capOutput,
  normalizeCommandHistory,
  normalizeCommandHistoryEntry,
  toCommandHistoryWire,
} from './normalizeCommandHistory';

const entry: CommandHistoryEntry = {
  id: 'e1',
  tabId: 'tab-1',
  timestamp: new Date('2026-12-05T10:00:00.000Z'),
  command: 'echo hi',
  output: 'hi',
  exitCode: 0,
  duration: 42,
  intercepted: false,
};

describe('toCommandHistoryWire', () => {
  // The Rust struct has no serde rename: these exact keys are what it deserializes.
  it('uses the snake_case keys the Rust CommandHistoryEntry reads', () => {
    expect(Object.keys(toCommandHistoryWire(entry, 'tab-1')).sort()).toEqual(
      [
        'command',
        'duration',
        'exit_code',
        'id',
        'intercepted',
        'output',
        'tab_id',
        'timestamp',
      ].sort()
    );
  });

  it('carries the values', () => {
    expect(toCommandHistoryWire(entry, 'tab-1')).toEqual({
      id: 'e1',
      tab_id: 'tab-1',
      timestamp: '2026-12-05T10:00:00.000Z',
      command: 'echo hi',
      output: 'hi',
      exit_code: 0,
      duration: 42,
      intercepted: false,
    });
  });

  it('never sends a camelCase key', () => {
    const keys = Object.keys(toCommandHistoryWire(entry, 'tab-1'));
    expect(keys).not.toContain('tabId');
    expect(keys).not.toContain('exitCode');
  });

  it('sends null for what the shell did not report, so serde reads None', () => {
    const wire = toCommandHistoryWire(
      { ...entry, exitCode: undefined, duration: undefined, intercepted: undefined },
      'tab-1'
    );
    expect(wire.exit_code).toBeNull();
    expect(wire.duration).toBeNull();
    expect(wire.intercepted).toBeNull();
  });

  it('sends whole numbers: Rust reads duration as u64 and exit_code as i32', () => {
    const wire = toCommandHistoryWire({ ...entry, exitCode: -1.9, duration: 12.7 }, 'tab-1');
    expect(wire.exit_code).toBe(-1);
    expect(wire.duration).toBe(12);
    expect(toCommandHistoryWire({ ...entry, duration: -5 }, 'tab-1').duration).toBe(0);
    expect(toCommandHistoryWire({ ...entry, duration: NaN }, 'tab-1').duration).toBeNull();
  });

  it('files the entry under the tab it is saved for', () => {
    expect(toCommandHistoryWire({ ...entry, tabId: 'other' }, 'tab-9').tab_id).toBe('tab-9');
  });

  it('keeps only the tail of a huge output', () => {
    const big = 'a'.repeat(MAX_PERSISTED_OUTPUT * 3) + 'END';
    const out = toCommandHistoryWire({ ...entry, output: big }, 'tab-1').output;
    expect(out.startsWith(PERSISTED_TRUNCATION_NOTICE)).toBe(true);
    expect(out.endsWith('END')).toBe(true);
    expect(out.length).toBe(MAX_PERSISTED_OUTPUT);
  });

  it('capping twice changes nothing, so a capped in-memory entry is not cut again on save', () => {
    const once = capOutput('a'.repeat(MAX_PERSISTED_OUTPUT * 2));
    expect(capOutput(once)).toBe(once);
  });

  it('does not start the kept tail on half of a surrogate pair', () => {
    // An emoji is two UTF-16 units; place it so the cut falls between them.
    const keep = MAX_PERSISTED_OUTPUT - PERSISTED_TRUNCATION_NOTICE.length;
    const text = 'x'.repeat(100) + '😀' + 'y'.repeat(keep - 1);
    expect(text.length - keep).toBe(101); // the cut index is the emoji's low surrogate
    const out = capOutput(text);
    expect(out.startsWith(PERSISTED_TRUNCATION_NOTICE + 'y')).toBe(true);
    // JSON.stringify writes a lone surrogate as \udXXX, which serde_json rejects.
    expect(JSON.stringify(out)).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
  });

  it('keeps a whole emoji that falls inside the tail', () => {
    const out = capOutput('x'.repeat(MAX_PERSISTED_OUTPUT * 2) + '😀');
    expect(out.endsWith('😀')).toBe(true);
  });

  it('clamps exit_code to the i32 range and duration to 0..MAX_SAFE_INTEGER', () => {
    const wire = (over: Partial<CommandHistoryEntry>) =>
      toCommandHistoryWire({ ...entry, ...over }, 'tab-1');
    expect(wire({ exitCode: 2147483648 }).exit_code).toBe(2147483647);
    expect(wire({ exitCode: -2147483649 }).exit_code).toBe(-2147483648);
    expect(wire({ exitCode: 2147483647 }).exit_code).toBe(2147483647);
    expect(wire({ exitCode: -2147483648 }).exit_code).toBe(-2147483648);
    expect(wire({ duration: 1e300 }).duration).toBe(Number.MAX_SAFE_INTEGER);
    expect(wire({ duration: -1e300 }).duration).toBe(0);
    expect(wire({ duration: Infinity }).duration).toBeNull();
    expect(wire({ exitCode: -Infinity }).exit_code).toBeNull();
    // 1e300 would be written as `1e+300`, which serde reads as neither u64 nor i32.
    expect(JSON.stringify(wire({ duration: 1e300 }).duration)).toBe('9007199254740991');
  });
});

describe('normalizeCommandHistory', () => {
  const row = {
    id: 'e1',
    tab_id: 'tab-1',
    timestamp: '2026-12-05T10:00:00.000Z',
    command: 'echo hi',
    output: 'hi',
    exit_code: 2,
    duration: 42,
    intercepted: true,
  };

  it('maps what load_command_history returns to the camelCase TS shape', () => {
    expect(normalizeCommandHistory([row], 'tab-1')).toEqual([
      {
        id: 'e1',
        tabId: 'tab-1',
        timestamp: new Date('2026-12-05T10:00:00.000Z'),
        command: 'echo hi',
        output: 'hi',
        exitCode: 2,
        duration: 42,
        intercepted: true,
      },
    ]);
  });

  it('reads null options as absent', () => {
    const [loaded] = normalizeCommandHistory(
      [{ ...row, exit_code: null, duration: null, intercepted: null }],
      'tab-1'
    );
    expect(loaded.exitCode).toBeUndefined();
    expect(loaded.duration).toBeUndefined();
    expect(loaded.intercepted).toBeUndefined();
  });

  it('round-trips with the wire mapper', () => {
    const [loaded] = normalizeCommandHistory([toCommandHistoryWire(entry, 'tab-1')], 'tab-1');
    expect(loaded).toEqual(entry);
  });

  it('drops rows that are not entries instead of failing the whole load', () => {
    const rows = [row, null, 'x', { id: 'no-command' }, { command: 'no-id' }];
    expect(normalizeCommandHistory(rows, 'tab-1').map((e) => e.id)).toEqual(['e1']);
  });

  it('puts a row with an unreadable time at the epoch rather than Invalid Date', () => {
    const loaded = normalizeCommandHistoryEntry({ ...row, timestamp: 'nope' }, 'tab-1');
    expect(loaded?.timestamp.getTime()).toBe(0);
  });

  it('treats a missing result as an empty history (browser mode has no backend)', () => {
    expect(normalizeCommandHistory(null, 'tab-1')).toEqual([]);
    expect(normalizeCommandHistory(undefined, 'tab-1')).toEqual([]);
  });

  it('throws when the backend answers with something that is not a list', () => {
    expect(() => normalizeCommandHistory({ error: 'x' }, 'tab-1')).toThrow(/list/);
  });
});
