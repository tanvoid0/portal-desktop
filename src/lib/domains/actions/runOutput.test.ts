import { describe, expect, it } from 'vitest';
import { ansiSpans, runErrorNote, runRequester, toTerminalText } from './runOutput';

describe('toTerminalText', () => {
  it('keeps only the last redraw of a \\r progress line', () => {
    expect(toTerminalText('start\n10%\r50%\r100%\ndone\n')).toBe('start\n100%\ndone\n');
  });

  it('shows a mid-redraw line (chunk ending in \\r) instead of blanking it', () => {
    expect(toTerminalText('Downloading 45%\r')).toBe('Downloading 45%');
  });

  it('strips colour codes and keeps CRLF line breaks', () => {
    expect(toTerminalText('\x1b[32mok\x1b[0m\r\nnext')).toBe('ok\nnext');
  });
});

describe('ansiSpans', () => {
  it('turns SGR colours into classes and resets on 0', () => {
    expect(ansiSpans('\x1b[32m  ok\x1b[0m no shadows')).toEqual([
      { text: '  ok', cls: 'text-green-400' },
      { text: ' no shadows', cls: '' },
    ]);
  });

  it('combines bold with a bright colour and merges equal neighbours', () => {
    expect(ansiSpans('\x1b[1;91mFAIL\x1b[1;91m!\x1b[22m x')).toEqual([
      { text: 'FAIL!', cls: 'text-red-300 font-bold' },
      { text: ' x', cls: 'text-red-300' },
    ]);
  });

  it('consumes 256/truecolour arguments instead of reading them as codes', () => {
    expect(ansiSpans('\x1b[38;2;1;32;3mrgb\x1b[38;5;2mbase')).toEqual([
      { text: 'rgb', cls: '' },
      { text: 'base', cls: 'text-green-400' },
    ]);
  });

  it('drops non-SGR escapes and keeps the last \\r redraw with its colour', () => {
    expect(ansiSpans('\x1b[33m10%\r50%\x1b[K\r100%\r')).toEqual([
      { text: '100%', cls: 'text-yellow-300' },
    ]);
  });
});

describe('runRequester', () => {
  it('is null for the user and names MCP clients', () => {
    expect(runRequester('user')).toBeNull();
    expect(runRequester(undefined)).toBeNull();
    expect(runRequester('mcp:claude')).toBe('MCP · claude');
  });
});

describe('runErrorNote', () => {
  const output = 'npm warn x\n> test\nFAIL  total price\n  expected 120, got 100\n';

  it('is nothing for a failure that only repeats the exit code and the output tail', () => {
    const error = 'Exit code 1\nFAIL  total price\nexpected 120, got 100';
    expect(runErrorNote(error, output, 1)).toBeNull();
  });

  it('matches through colour codes and indentation', () => {
    expect(runErrorNote('Exit code 2\n\x1b[31mFAIL\x1b[0m  total price', output, 2)).toBeNull();
  });

  it('keeps what the output does not have', () => {
    expect(runErrorNote('Working directory does not exist: D:/gone', '', null)).toBe(
      'Working directory does not exist: D:/gone'
    );
    expect(runErrorNote('Exit code 1\nStep timed out after 30s', output, 1)).toBe(
      'Step timed out after 30s'
    );
    expect(runErrorNote('Stopped by user', output, null)).toBe('Stopped by user');
  });

  it('keeps an exit code line the badge does not show', () => {
    expect(runErrorNote('Exit code 3', '', null)).toBe('Exit code 3');
    expect(runErrorNote('Exit code 3', '', 1)).toBe('Exit code 3');
  });

  it('is nothing without an error', () => {
    expect(runErrorNote(null, output, 1)).toBeNull();
    expect(runErrorNote('  ', output, 1)).toBeNull();
  });
});
