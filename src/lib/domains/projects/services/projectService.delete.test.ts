import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  closeTabsForResource: vi.fn(),
}));

// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: mocks.invoke,
}));
vi.mock('$lib/domains/terminal/stores/terminalStore', () => ({
  terminalActions: { closeTabsForResource: mocks.closeTabsForResource },
}));

import { projectService } from './projectService';

describe('projectService.deleteProject closes the project terminal tabs (QA-208)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.invoke.mockResolvedValue(undefined);
  });

  it('after the project is deleted, closes the tabs opened for it', async () => {
    await projectService.deleteProject('7');

    expect(mocks.invoke).toHaveBeenCalledWith('delete_project', { id: 7 });
    await vi.waitFor(() => expect(mocks.closeTabsForResource).toHaveBeenCalledWith('project', '7'));
  });

  it('keeps the tabs when the delete fails', async () => {
    mocks.invoke.mockRejectedValueOnce(new Error('db is locked'));

    await expect(projectService.deleteProject('7')).rejects.toThrow('db is locked');
    // Let a wrongly started close run before looking.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocks.closeTabsForResource).not.toHaveBeenCalled();
  });
});
