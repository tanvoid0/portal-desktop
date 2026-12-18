import { describe, expect, it } from 'vitest';
import { stripTerminalControl } from './terminalText';

describe('stripTerminalControl', () => {
  it('leaves plain text, tabs, newlines and bracketed words alone', () => {
    const text = 'build ok [x] 5;3H ?25h\n\tindented\nnext line\n';
    expect(stripTerminalControl(text)).toBe(text);
    expect(stripTerminalControl('')).toBe('');
  });

  it('strips CSI sequences, private parameters included', () => {
    expect(stripTerminalControl('\x1b[?9001h\x1b[?1004hhi\x1b[?25h\x1b[?1004l')).toBe('hi');
    expect(stripTerminalControl('a\x1b[>4;2mb\x1b[=1c\x1b[<ux\x1b[2 qy')).toBe('abxy');
    expect(stripTerminalControl('a\x1b[3;1Hb\x1b[2Kc\x1b[10Ad')).toBe('abcd');
  });

  it('strips SGR colour and keeps the text', () => {
    expect(stripTerminalControl('\x1b[31;1mfail\x1b[0m \x1b[38;2;1;2;3mrgb\x1b[m')).toBe(
      'fail rgb'
    );
  });

  it('strips an OSC ended by BEL and one ended by ESC backslash', () => {
    expect(stripTerminalControl('\x1b]0;C:\\Windows\\powershell.exe\x07hello')).toBe('hello');
    expect(stripTerminalControl('\x1b]133;A;/c/Users\x1b\\hello\x1b]133;B;0\x1b\\')).toBe('hello');
  });

  it('strips DCS and APC strings', () => {
    expect(stripTerminalControl('a\x1bP1$r0m\x1b\\b\x1b_Gi=1;OK\x1b\\c')).toBe('abc');
  });

  it('does not let an unterminated OSC swallow the text after a new escape', () => {
    expect(stripTerminalControl('\x1b]0;title\x1b[mhello')).toBe('hello');
  });

  it('drops an unterminated OSC or CSI at the end of the text', () => {
    expect(stripTerminalControl('done\x1b]0;tit')).toBe('done');
    expect(stripTerminalControl('done\x1b[?90')).toBe('done');
    expect(stripTerminalControl('done\x1b')).toBe('done');
  });

  it('never shows part of a control sequence while the buffer is still growing', () => {
    const raw = '\x1b[?9001h\x1b]0;title\x07\x1b[32mgreen\x1b[0m\r\nline2\r\n\x1b]133;D;0\x1b\\';
    const whole = stripTerminalControl(raw);
    expect(whole).toBe('green\nline2\n');
    // The agent reads the buffer while the command is still printing, so it ends anywhere,
    // inside a sequence included: the text read then is always the start of the final text.
    for (let cut = 1; cut < raw.length; cut++) {
      const partial = stripTerminalControl(raw.slice(0, cut));
      expect(whole.startsWith(partial), `cut at ${cut}: ${JSON.stringify(partial)}`).toBe(true);
    }
  });

  it('turns CRLF into LF and keeps the last state of a \\r redraw', () => {
    expect(stripTerminalControl('a\r\nb\r\n')).toBe('a\nb\n');
    expect(stripTerminalControl('10%\r50%\r100%\r\ndone')).toBe('100%\ndone');
  });

  it('removes stray BEL and other control characters', () => {
    expect(stripTerminalControl('a\x07b\x00c\x7fd\x08e')).toBe('abcde');
  });

  it('turns the QA-322 ConPTY stream into the command output', () => {
    const raw =
      '\x1b[?9001h\x1b[?1004h\x1b[m\x1b]0;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\x07\x1b[?25hqa309-hello\r\n\nProcess exited with code: 0\n\x1b[?9001l\x1b[?1004l';
    expect(stripTerminalControl(raw).trim()).toBe('qa309-hello\n\nProcess exited with code: 0');
  });
});
