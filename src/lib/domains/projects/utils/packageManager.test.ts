import { describe, expect, it } from 'vitest';
import {
  PACKAGE_MANAGER_CHOICES,
  autoPackageManagerLabel,
  effectivePackageManager,
  isJsPackageManager,
  normalizePackageManagerOverride,
  showPackageManagerPicker,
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

describe('a project with nothing detected, or not known yet (QA-129)', () => {
  it('does not claim npm was detected', () => {
    expect(autoPackageManagerLabel(null)).toBe('Auto (default: npm)');
    expect(autoPackageManagerLabel(undefined)).toBe('Auto');
    expect(autoPackageManagerLabel('pnpm')).toBe('Auto (detected: pnpm)');
  });

  it('takes a pin when nothing was detected, offers none while unknown', () => {
    expect(showPackageManagerPicker(null, null)).toBe(true);
    expect(showPackageManagerPicker(undefined, null)).toBe(false);
    expect(showPackageManagerPicker(undefined, 'npm')).toBe(true);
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

  it('applies the pin whatever the case of the detected JS manager', () => {
    expect(effectivePackageManager('npm', 'PNPM')).toBe('npm');
    expect(effectivePackageManager('npm', 'Yarn')).toBe('npm');
  });

  it('ignores the pin on a project that is not JS-family', () => {
    for (const detected of ['cargo', 'Cargo', 'pip', 'poetry', 'go', 'maven']) {
      expect(effectivePackageManager('npm', detected)).toBe(detected);
    }
  });
});

describe('isJsPackageManager', () => {
  it('is true for the four JS managers only', () => {
    for (const pm of PACKAGE_MANAGER_CHOICES) expect(isJsPackageManager(pm)).toBe(true);
    expect(isJsPackageManager('NPM')).toBe(true);
    expect(isJsPackageManager('cargo')).toBe(false);
    expect(isJsPackageManager(undefined)).toBe(false);
  });
});

describe('showPackageManagerPicker', () => {
  it('shows for a JS-family project, pinned or not', () => {
    for (const detected of ['npm', 'pnpm', 'yarn', 'bun', 'PNPM']) {
      expect(showPackageManagerPicker(detected, null)).toBe(true);
    }
    expect(showPackageManagerPicker('pnpm', 'npm')).toBe(true);
  });

  it('is hidden on a non-JS project with no pin', () => {
    for (const detected of ['cargo', 'pip', 'go', undefined]) {
      expect(showPackageManagerPicker(detected, null)).toBe(false);
      expect(showPackageManagerPicker(detected, undefined)).toBe(false);
      expect(showPackageManagerPicker(detected, '')).toBe(false);
    }
  });

  it('stays on a non-JS project that already has a pin, so it can be cleared', () => {
    expect(showPackageManagerPicker('cargo', 'npm')).toBe(true);
  });
});
