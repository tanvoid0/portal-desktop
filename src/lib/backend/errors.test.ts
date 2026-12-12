import { describe, expect, it } from 'vitest';
import { asBackendError, BackendError, neverArrived, VAULT_LOCKED_MESSAGE } from './errors';

describe('an IPC rejection becomes the same BackendError the HTTP transport throws', () => {
  it('reads a Tauri `Result<_, String>` string as `command_failed`', () => {
    const failure = asBackendError('create_task: title is empty', 'create_task');
    expect(failure).toBeInstanceOf(BackendError);
    expect(failure.code).toBe('command_failed');
    // The text is untouched: callers that match on it keep working.
    expect(failure.message).toBe('create_task: title is empty');
    expect(failure.command).toBe('create_task');
  });

  it('reads the vault sentence as `vault_locked`, wherever it sits in the text', () => {
    const failure = asBackendError(
      `decrypt_credential: ${VAULT_LOCKED_MESSAGE}`,
      'decrypt_credential'
    );
    expect(failure.code).toBe('vault_locked');
  });

  it('keeps a BackendError as it is, and names the command for anything else', () => {
    const original = new BackendError('payload_too_large', 'too big', 'coder_save_attachment');
    expect(asBackendError(original, 'coder_save_attachment')).toBe(original);
    expect(asBackendError({ weird: true }, 'get_all_projects').message).toBe(
      'get_all_projects failed'
    );
  });
});

describe('neverArrived', () => {
  it('is true only for the two codes that prove the command did not run', () => {
    const codes = ['backend_down', 'starting', 'unreachable', 'command_failed'] as const;
    expect(codes.map((c) => neverArrived(new BackendError(c, 'x', 'c')))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(neverArrived(new Error('x'))).toBe(false);
  });
});
