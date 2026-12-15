import { describe, it, expect } from 'vitest';
import { isFailedSourceQuery, wantsVaultCredential } from './sourceHints';

const AUTH_FAILED =
  'password authentication failed for user "postgres" — the default credentials didn\'t work, so this is a real password, not a down service. Save the real username/password as a vault credential for this connection.';

describe('wantsVaultCredential', () => {
  it('offers it for a found source (SDK service or Docker container) refused the default login', () => {
    expect(wantsVaultCredential('sdk:postgresql', AUTH_FAILED)).toBe(true);
    expect(wantsVaultCredential('docker:3f9a1c', AUTH_FAILED)).toBe(true);
  });

  it('does not for a source already built from a vault credential (wrong or rotated password)', () => {
    expect(wantsVaultCredential('0b1c2d3e-uuid', AUTH_FAILED)).toBe(false);
    expect(wantsVaultCredential('portal-self', AUTH_FAILED)).toBe(false);
  });

  it('leaves other failures alone', () => {
    expect(wantsVaultCredential('sdk:postgresql', 'Vault is locked')).toBe(false);
    expect(
      wantsVaultCredential(
        'docker:3f9a1c',
        'connection refused — nothing is listening on this host/port'
      )
    ).toBe(false);
    expect(wantsVaultCredential('docker:3f9a1c', '')).toBe(false);
  });
});

describe('isFailedSourceQuery', () => {
  it('matches only errored per-source queries', () => {
    expect(isFailedSourceQuery(['database', 'sdk:redis', 'redis', 'dbs'], 'error')).toBe(true);
    expect(isFailedSourceQuery(['database', 'docker:1', 'tables'], 'error')).toBe(true);
    expect(isFailedSourceQuery(['database', 'docker:1', 'tables'], 'success')).toBe(false);
    expect(isFailedSourceQuery(['database', 'sources'], 'error')).toBe(false);
    expect(isFailedSourceQuery(['credentials', 'status'], 'error')).toBe(false);
  });
});
