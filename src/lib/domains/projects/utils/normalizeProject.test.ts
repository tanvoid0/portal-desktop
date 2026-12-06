import { describe, expect, it } from 'vitest';
import { normalizeProject } from './normalizeProject';

const base = { id: 1, name: 'demo', path: 'D:/demo' };

describe('normalizeProject package_manager_override', () => {
  it('carries a pinned manager from the snake_case payload', () => {
    expect(
      normalizeProject({ ...base, package_manager_override: 'npm' }).package_manager_override
    ).toBe('npm');
  });

  it('accepts the camelCase payload and normalizes case and whitespace', () => {
    expect(
      normalizeProject({ ...base, packageManagerOverride: ' Yarn ' }).package_manager_override
    ).toBe('yarn');
  });

  it('maps null, missing and unsupported values to null (auto)', () => {
    expect(
      normalizeProject({ ...base, package_manager_override: null }).package_manager_override
    ).toBeNull();
    expect(normalizeProject(base).package_manager_override).toBeNull();
    expect(
      normalizeProject({ ...base, package_manager_override: 'cargo' }).package_manager_override
    ).toBeNull();
  });
});
