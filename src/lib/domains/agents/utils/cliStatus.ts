import type { BackendStatus } from '../generated';

export type CliState = 'ready' | 'signed-out' | 'missing';

/**
 * `signed_in` is `null` for a CLI that has no sign-in check that stays off the network, and that
 * is not "signed out": such a CLI reads as ready once it is installed.
 */
export function cliState(s: BackendStatus): CliState {
  if (!s.detected) return 'missing';
  return s.signed_in === false ? 'signed-out' : 'ready';
}

export const CLI_STATE_LABEL: Record<CliState, string> = {
  ready: 'Ready',
  'signed-out': 'Signed out',
  missing: 'Not installed',
};

/** What the Sign-in row says, saying so when the CLI cannot tell. */
export function signInLabel(s: BackendStatus): string {
  if (!s.detected) return '—';
  if (s.signed_in === true) return s.auth_method ? `Signed in with ${s.auth_method}` : 'Signed in';
  if (s.signed_in === false) return 'Signed out';
  return 'Not checked';
}
