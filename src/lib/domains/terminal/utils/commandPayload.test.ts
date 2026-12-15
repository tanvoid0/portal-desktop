import { afterEach, describe, expect, it, vi } from 'vitest';
import { commandPayload } from './commandPayload';

afterEach(() => vi.unstubAllGlobals());

/** QA-319. The command bar sent `\r\n` on Windows: bash read it as two Enters. */
describe('what the command bar sends to run a command', () => {
  it('is the line and a single Enter, which is `\\r` and nothing after it', () => {
    expect(commandPayload('echo hi')).toBe('echo hi\r');
  });

  it('is the same on every platform, whatever the user agent says', () => {
    for (const userAgent of [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      'Mozilla/5.0 (X11; Linux x86_64)',
    ]) {
      vi.stubGlobal('navigator', { userAgent });
      expect(commandPayload('git status')).toBe('git status\r');
    }
  });

  it('holds no `\\n` for a one-line command, so no second Enter reaches the shell', () => {
    expect(commandPayload('ls -la')).not.toContain('\n');
  });

  it('sends several lines as one bracketed paste, then the Enter', () => {
    expect(commandPayload('cd src\nls')).toBe('\x1b[200~cd src\nls\x1b[201~\r');
  });
});
