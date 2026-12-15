import { beforeEach, describe, expect, it, vi } from 'vitest';

const registry = vi.hoisted(() => ({
  frameworks: vi.fn((): { name: string }[] => []),
  packageManagers: vi.fn((): { name: string }[] => []),
}));
// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: vi.fn(),
}));
vi.mock('$lib/domains/projects/utils/iconRegistry', () => ({
  projectIconRegistry: {
    resolveFrameworks: registry.frameworks,
    resolvePackageManagers: registry.packageManagers,
  },
}));

import type { Project } from '$lib/domains/projects/types';
import { buildDefaultActions } from './defaults';
import {
  profileFromProject,
  resolveDetectedPackageManagerName,
  resolvePackageManagerName,
} from './profile';

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: '1',
    name: 'demo',
    path: 'D:/demo',
    framework_ids: [],
    package_manager_ids: [7],
    language_ids: [],
    ...overrides,
  } as unknown as Project;
}

describe('resolvePackageManagerName', () => {
  beforeEach(() => {
    registry.frameworks.mockReturnValue([]);
    registry.packageManagers.mockReturnValue([{ name: 'pnpm' }]);
  });

  it('returns the detected manager when no override is pinned', () => {
    expect(resolvePackageManagerName(project())).toBe('pnpm');
    expect(resolvePackageManagerName(project({ package_manager_override: null }))).toBe('pnpm');
  });

  it('returns the pinned manager over a detected pnpm', () => {
    expect(resolvePackageManagerName(project({ package_manager_override: 'npm' }))).toBe('npm');
    expect(resolveDetectedPackageManagerName(project({ package_manager_override: 'npm' }))).toBe(
      'pnpm'
    );
  });

  it('ignores a pin that is not a supported manager', () => {
    expect(resolvePackageManagerName(project({ package_manager_override: 'cargo' }))).toBe('pnpm');
  });

  it('pins a manager even when detection found nothing', () => {
    registry.packageManagers.mockReturnValue([]);
    expect(resolvePackageManagerName(project())).toBe('npm');
    expect(resolvePackageManagerName(project({ package_manager_override: 'yarn' }))).toBe('yarn');
  });
});

describe('profileFromProject with a pinned package manager', () => {
  beforeEach(() => {
    registry.frameworks.mockReturnValue([{ name: 'Next.js' }]);
    registry.packageManagers.mockReturnValue([{ name: 'pnpm' }]);
  });

  it('carries the pin into the profile', () => {
    expect(profileFromProject(project({ package_manager_override: 'npm' })).packageManager).toBe(
      'npm'
    );
    expect(profileFromProject(project()).packageManager).toBe('pnpm');
  });

  it('makes the default actions run with the pinned manager', () => {
    const commands = Object.fromEntries(
      buildDefaultActions(profileFromProject(project({ package_manager_override: 'npm' }))).map(
        (a) => [a.id, a.command]
      )
    );
    expect(commands.test).toBe('npm run test');
    expect(commands.build).toBe('npm run build');
    expect(commands.install).toBe('npm install');
  });

  it('leaves the cargo defaults alone on a Rust project pinned to npm', () => {
    registry.frameworks.mockReturnValue([{ name: 'Rust' }]);
    registry.packageManagers.mockReturnValue([{ name: 'cargo' }]);

    const profile = profileFromProject(project({ package_manager_override: 'npm' }));
    const commands = Object.fromEntries(buildDefaultActions(profile).map((a) => [a.id, a.command]));

    expect(profile.packageManager).toBe('cargo');
    expect(commands.build).toBe('cargo build');
    expect(commands.test).toBe('cargo test');
    expect(commands.install).toBe('cargo fetch');
  });

  it('keeps the detected manager in the default actions without a pin', () => {
    const commands = Object.fromEntries(
      buildDefaultActions(profileFromProject(project())).map((a) => [a.id, a.command])
    );
    expect(commands.test).toBe('pnpm test');
    expect(commands.install).toBe('pnpm install');
  });
});

describe('profileFromProject for an Expo + TypeScript project (QA-207)', () => {
  beforeEach(() => {
    registry.frameworks.mockReturnValue([{ name: 'React' }, { name: 'Expo' }]);
    registry.packageManagers.mockReturnValue([{ name: 'pnpm' }]);
  });

  it('offers expo build, lint and a typecheck from a registered project', () => {
    const profile = profileFromProject(project());
    // What the resolver probes from package.json and tsconfig.json.
    profile.scripts = { start: 'expo start', android: 'expo start --android' };
    profile.tscChecksRoot = true;
    const commands = Object.fromEntries(buildDefaultActions(profile).map((a) => [a.id, a.command]));

    expect(commands).toEqual({
      install: 'pnpm install',
      dev: 'pnpm start',
      build: 'pnpm exec expo export',
      lint: 'pnpm exec expo lint',
      typecheck: 'pnpm exec tsc --noEmit',
    });
  });
});
