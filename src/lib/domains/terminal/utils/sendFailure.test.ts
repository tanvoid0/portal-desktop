import { describe, expect, it } from 'vitest';
import { describeSendFailure } from './sendFailure';

/** NEW-B. The toast for a command that could not be sent said nothing about why. */
describe('the reason a send to a shell failed', () => {
  it('says the shell has ended, what to do, and keeps the backend message, for a shell that is gone', () => {
    const text = describeSendFailure(new Error('No stdin handle found for process'));

    expect(text).toContain('The shell in this tab has ended');
    expect(text).toContain('open a new tab');
    expect(text).toContain('No stdin handle found for process');
  });

  it('says the same for a process the backend does not know', () => {
    expect(describeSendFailure(new Error('Process not found'))).toContain(
      'The shell in this tab has ended'
    );
  });

  it('reads a message that came as a plain string, as Tauri commands reject', () => {
    expect(describeSendFailure('No stdin handle found for process')).toContain('has ended');
  });

  it('gives any other failure as it is, without claiming the shell ended', () => {
    const text = describeSendFailure(new Error('Failed to send input: The pipe is being closed.'));

    expect(text).toBe('Failed to send input: The pipe is being closed.');
    expect(text).not.toContain('has ended');
  });

  it('still says something when the failure is not an error at all', () => {
    expect(describeSendFailure({ code: 5 })).toBe('Unknown error');
    expect(describeSendFailure(undefined)).toBe('Unknown error');
  });
});
