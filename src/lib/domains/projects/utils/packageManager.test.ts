import { describe, expect, it } from 'vitest';
import {
  PACKAGE_MANAGER_CHOICES,
  effectivePackageManager,
  normalizePackageManagerOverride,
} from './packageManager';

describe('normalizePackageManagerOverride', () => {
  it('keeps each supported manager', () => {
    for (const pm of PACKAGE_MANAGER_CHOICES) {
      expect(normalizePackageManagerOverride(pm)).toBe(pm);
    }
  });

  it('is case-insensitive and trims whitespace', () => {
    expect(normalizePackageManagerOverride('PNPM')).toBe('pnpm');
    expect(normalizePackageManagerOverride('  Yarn ')).toBe('yarn');
  });

  it('treats null, undefined, blank and non-strings as auto', () => {
    expect(normalizePackageManagerOverride(null)).toBeNull();
    expect(normalizePackageManagerOverride(undefined)).toBeNull();
    expect(normalizePackageManagerOverride('')).toBeNull();
    expect(normalizePackageManagerOverride('   ')).toBeNull();
    expect(normalizePackageManagerOverride(42)).toBeNull();
    expect(normalizePackageManagerOverride({})).toBeNull();
  });

  it('rejects managers Actions cannot build commands for', () => {
    expect(normalizePackageManagerOverride('cargo')).toBeNull();
    expect(normalizePackageManagerOverride('pnpm; rm -rf')).toBeNull();
  });
});

describe('effectivePackageManager', () => {
  it('prefers a valid override over the detected manager', () => {
    expect(effectivePackageManager('npm', 'pnpm')).toBe('npm');
    expect(effectivePackageManager(' Bun ', 'pnpm')).toBe('bun');
  });

  it('falls back to the detected manager when there is no valid override', () => {
    expect(effectivePackageManager(null, 'pnpm')).toBe('pnpm');
    expect(effectivePackageManager(undefined, 'yarn')).toBe('yarn');
    expect(effectivePackageManager('', 'pnpm')).toBe('pnpm');
    expect(effectivePackageManager('cargo', 'pnpm')).toBe('pnpm');
  });

  it('passes an undetected manager through unchanged', () => {
    expect(effectivePackageManager(null, undefined)).toBeUndefined();
    expect(effectivePackageManager('npm', undefined)).toBe('npm');
  });
});
