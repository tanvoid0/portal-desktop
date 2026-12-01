import { describe, expect, it } from 'vitest';
import type { LogRecord } from '../types';
import { filterLogs, formatLogLine, splitMessage, type LogFilter } from './logLines';

const entry = (seq: number, over: Partial<LogRecord>): LogRecord => ({
  seq,
  ts: '2026-12-01T05:50:00.123Z',
  level: 'INFO',
  source: 'backend',
  message: '',
  ...over,
});

const entries = [
  entry(0, { message: 'Application starting', context: 'Tauri' }),
  entry(1, { level: 'WARN', message: 'rpc failed', context: 'rpc' }),
  entry(2, { level: 'ERROR', source: 'frontend', message: 'TypeError: x', context: 'uncaught' }),
];

const all: LogFilter = { search: '', minLevel: 'all', source: 'all', context: 'all' };
const seqs = (filter: Partial<LogFilter>) =>
  filterLogs(entries, { ...all, ...filter }).map((e) => e.seq);

describe('filterLogs', () => {
  it('keeps a level and everything worse', () => {
    expect(seqs({ minLevel: 'WARN' })).toEqual([1, 2]);
    expect(seqs({ minLevel: 'ERROR' })).toEqual([2]);
  });

  it('searches message and context, ignoring case', () => {
    expect(seqs({ search: 'TAURI' })).toEqual([0]);
    expect(seqs({ search: 'typeerror' })).toEqual([2]);
  });

  it('combines source and context', () => {
    expect(seqs({ source: 'frontend' })).toEqual([2]);
    expect(seqs({ source: 'backend', context: 'rpc' })).toEqual([1]);
    expect(seqs({ source: 'frontend', context: 'rpc' })).toEqual([]);
  });
});

describe('splitMessage', () => {
  it('leaves a plain message whole', () => {
    expect(splitMessage('[1] not json {x')).toEqual({
      text: '[1] not json {x',
      stack: null,
      data: null,
    });
  });

  it('pulls out trailing JSON', () => {
    expect(splitMessage('Toast Error: nope {"description":"d","n":[1]}')).toEqual({
      text: 'Toast Error: nope',
      stack: null,
      data: JSON.stringify({ description: 'd', n: [1] }, null, 2),
    });
  });

  it('pulls out a stack', () => {
    expect(splitMessage('Error: boom\n    at a (x.js:1:2)\n    at b (y.js:3:4)')).toEqual({
      text: 'Error: boom',
      stack: '    at a (x.js:1:2)\n    at b (y.js:3:4)',
      data: null,
    });
  });
});

describe('formatLogLine', () => {
  it('writes time, level, origin and message', () => {
    expect(formatLogLine(entries[1])).toBe(
      '2026-12-01T05:50:00.123Z WARN  backend/rpc: rpc failed'
    );
  });
});
