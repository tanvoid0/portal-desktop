import { describe, expect, it } from 'vitest';
import type { BackendStatus } from '../generated';
import { cliState, signInLabel } from './cliStatus';

const status = (over: Partial<BackendStatus>): BackendStatus => ({
  id: 'x',
  display_name: 'X',
  detected: true,
  path: 'C:\\bin\\x.exe',
  version: '1.0.0',
  signed_in: null,
  auth_method: null,
  hint: null,
  ...over,
});

describe('cliState', () => {
  it('is missing until the CLI is found, whatever else it says', () => {
    expect(cliState(status({ detected: false, signed_in: true }))).toBe('missing');
  });

  it('is signed out only when the CLI said so', () => {
    expect(cliState(status({ signed_in: false }))).toBe('signed-out');
  });

  it('reads a CLI that cannot tell as ready, not signed out', () => {
    expect(cliState(status({ signed_in: null }))).toBe('ready');
    expect(cliState(status({ signed_in: true }))).toBe('ready');
  });
});

describe('signInLabel', () => {
  it('names how it is signed in', () => {
    expect(signInLabel(status({ signed_in: true, auth_method: 'claude.ai' }))).toBe(
      'Signed in with claude.ai'
    );
    expect(signInLabel(status({ signed_in: true }))).toBe('Signed in');
  });

  it('says so when the CLI cannot tell, and shows nothing for a missing one', () => {
    expect(signInLabel(status({ signed_in: null }))).toBe('Not checked');
    expect(signInLabel(status({ signed_in: false }))).toBe('Signed out');
    expect(signInLabel(status({ detected: false }))).toBe('—');
  });
});
