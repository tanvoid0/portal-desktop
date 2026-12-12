// QA-371: what Quick Run's "Package manager" reads for a picked project.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ packageManagers: vi.fn() }));
vi.mock('svelte/reactivity', () => ({ SvelteMap: class extends Map {} }));
// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: vi.fn(),
}));
vi.mock('$lib/utils/toast', () => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }));
vi.mock('$lib/domains/ide', () => ({
  ideService: { getAllFrameworks: async () => [], getSuggestedFrameworks: async () => [] },
}));
vi.mock('$lib/domains/languages', () => ({
  languageService: { getAllLanguages: async () => [], getSuggestedLanguages: async () => [] },
}));
vi.mock('$lib/domains/package_managers', () => ({
  packageManagerService: {
    getAllPackageManagers: mocks.packageManagers,
    getSuggestedPackageManagers: async () => [],
  },
}));

import type { Project } from '$lib/domains/projects/types';

// As a normalized project arrives: ids only, no `package_manager` name.
const project = (ids: number[], pin: string | null = null) =>
  ({ package_manager_ids: ids, package_manager_override: pin }) as unknown as Project;
const PNPM = 7;
const CARGO = 8;

async function fresh() {
  vi.resetModules();
  return (await import('./quickRunPackageManager')).quickRunPackageManager;
}

describe('quickRunPackageManager', () => {
  beforeEach(() => {
    mocks.packageManagers.mockReset().mockResolvedValue([
      { id: PNPM, name: 'pnpm', icon: '' },
      { id: CARGO, name: 'cargo', icon: '' },
    ]);
  });

  it('names the detected manager of an unpinned project, before the registry has loaded', async () => {
    const pick = await fresh();
    expect(await pick(project([PNPM]))).toBe('pnpm');
  });

  it("follows each pick, never keeping the previous project's manager", async () => {
    const pick = await fresh();
    expect(await pick(project([], 'yarn'))).toBe('yarn');
    expect(await pick(project([PNPM]))).toBe('pnpm');
    expect(await pick(project([PNPM], 'bun'))).toBe('bun');
    expect(await pick(project([]))).toBe('npm');
  });

  it('stays on the managers the select offers for a non-JS project', async () => {
    const pick = await fresh();
    expect(await pick(project([CARGO]))).toBe('npm');
    expect(await pick(project([CARGO], 'yarn'))).toBe('npm');
  });

  it('still honours the pin when the registry cannot be read', async () => {
    mocks.packageManagers.mockRejectedValue(new Error('db is locked'));
    const pick = await fresh();
    expect(await pick(project([PNPM], 'yarn'))).toBe('yarn');
    expect(await pick(project([PNPM]))).toBe('npm');
  });
});
