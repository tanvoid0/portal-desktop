// QA-129: what "Runs with" reads from the icon registry around its load.
// Node resolves Svelte to its server build, where nothing is reactive, and the browser
// test project does not start on the dev machine, so reactivity is only checked as far
// as the tables being SvelteMaps.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  packageManagers: vi.fn(),
  toast: { error: vi.fn(() => 'toast-1'), dismiss: vi.fn() },
}));
vi.mock('svelte/reactivity', () => ({ SvelteMap: class extends Map {} }));
// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: vi.fn(),
}));
vi.mock('$lib/utils/toast', () => ({ toast: mocks.toast }));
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

const pnpm = { id: 7, name: 'pnpm', icon: '' };
const project = (...ids: number[]) => ({ package_manager_ids: ids }) as unknown as Project;

async function fresh() {
  vi.resetModules();
  const { SvelteMap } = await import('svelte/reactivity');
  const { projectIconRegistry: registry } =
    await import('$lib/domains/projects/utils/iconRegistry');
  const { resolveDetectedPackageManagerName: detected } = await import('./profile');
  return { SvelteMap, registry, detected };
}

describe('detected package manager around the registry load', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.packageManagers.mockResolvedValue([pnpm]);
  });

  it('claims nothing before the load, from tables a derived can follow', async () => {
    const { SvelteMap, registry, detected } = await fresh();
    expect(detected(project(7))).toBeUndefined();
    expect(detected(project())).toBeNull();

    await registry.ensureLoaded();
    expect(detected(project(7))).toBe('pnpm');
    expect(registry['packageManagersById']).toBeInstanceOf(SvelteMap);
  });

  it('says a read failed, keeps the control, and reads again next time', async () => {
    mocks.packageManagers.mockRejectedValueOnce(new Error('db is locked'));
    const { registry, detected } = await fresh();

    await registry.ensureLoaded();
    expect(mocks.toast.error).toHaveBeenCalledWith(
      'Could not read the tech stack lists',
      expect.stringContaining('db is locked')
    );
    // null, not undefined: the picker shows.
    expect(detected(project(7))).toBeNull();

    await registry.ensureLoaded();
    expect(detected(project(7))).toBe('pnpm');
    expect(mocks.toast.dismiss).toHaveBeenCalledWith('toast-1');
  });

  it('reads again for a manager added after the load', async () => {
    const { registry, detected } = await fresh();
    await registry.ensureLoaded();
    mocks.packageManagers.mockResolvedValue([pnpm, { id: 9, name: 'yarn', icon: '' }]);

    await registry.ensureNames(project(9));
    expect(detected(project(9))).toBe('yarn');
  });

  it('reads once for an id the table does not have, unless that read failed', async () => {
    const { registry } = await fresh();
    await registry.ensureLoaded();

    await Promise.all([registry.ensureNames(project(99)), registry.ensureNames(project(99))]);
    await registry.ensureNames(project(99));
    expect(mocks.packageManagers).toHaveBeenCalledTimes(2); // the load and one re-read

    mocks.packageManagers.mockRejectedValueOnce(new Error('db is locked'));
    await registry.ensureNames(project(100)); // its re-read fails
    await registry.ensureNames(project(100)); // retries the load, then re-reads for the id
    await registry.ensureNames(project(100));
    expect(mocks.packageManagers).toHaveBeenCalledTimes(5);
  });
});
