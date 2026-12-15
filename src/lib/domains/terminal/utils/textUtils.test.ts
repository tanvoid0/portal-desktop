import { describe, expect, it } from 'vitest';
import { cleanTerminalOutput, dropCommandEcho, stripAnsiCodes, stripForDisplay } from './textUtils';

const ST = '\x1b\\';

describe('stripAnsiCodes', () => {
  it('takes the whole string terminator of an OSC sequence, not its ESC alone (QA-313)', () => {
    // The shell's OSC 133 markers end in ESC \: the backslash used to stay in the text.
    expect(stripAnsiCodes(`out\x1b]133;B;0${ST}\x1b]133;A;C:\\work${ST}next`)).toBe('outnext');
  });

  it('still takes an OSC sequence ended by BEL or by nothing', () => {
    expect(stripAnsiCodes('a\x1b]0;title\x07b')).toBe('ab');
    expect(stripAnsiCodes('a\x1b]0;title')).toBe('a');
  });

  it('keeps the escape sequence that follows an unterminated OSC one', () => {
    expect(stripAnsiCodes('a\x1b]0;title\x1b[31mred')).toBe('ared');
  });

  it('drops a string terminator whose sequence is gone', () => {
    expect(stripAnsiCodes(`a${ST}b`)).toBe('ab');
  });
});

describe('cleanTerminalOutput', () => {
  it('leaves no backslash from the markers of a shell that exits', () => {
    const raw = `exit\r\n\x1b]133;B;0${ST}\x1b]133;A;C:\\work${ST}`;
    expect(cleanTerminalOutput(raw)).toBe('exit');
  });
});

describe('dropCommandEcho', () => {
  it('takes the echoed command off the front', () => {
    expect(dropCommandEcho('exit', 'exit')).toBe('');
    expect(dropCommandEcho('echo hi\nhi', ' echo   hi ')).toBe('hi');
  });

  it('keeps output that does not start with the command', () => {
    expect(dropCommandEcho('hi\nexit', 'exit')).toBe('hi\nexit');
    expect(dropCommandEcho('anything', '')).toBe('anything');
  });
});

describe('stripForDisplay', () => {
  it('takes the whole string terminator too', () => {
    expect(stripForDisplay(`a\x1b]133;B;0${ST}b`)).toBe('ab');
  });
});
