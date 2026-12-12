import { beforeEach, describe, expect, it, vi } from 'vitest';

const takeBootRestore = vi.hoisted(() => vi.fn());
const isTauriEnvironment = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/utils/restartApp', () => ({ restartApp: vi.fn() }));
vi.mock('$lib/utils/toast', () => ({
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() },
}));
vi.mock('$lib/utils/tauri', () => ({ isTauriEnvironment }));
vi.mock('../api/syncApi', () => ({ pullSync: vi.fn(), takeBootRestore }));

const { announceBootRestore } = await import('./restore.svelte');
const { toast } = await import('$lib/utils/toast');

describe('announceBootRestore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isTauriEnvironment.mockReturnValue(true);
  });

  // A browser tab is covered by the same check: `isTauriEnvironment()` is false
  // there now that nothing fakes Tauri's internals (ADR-0001 step 5), and
  // `sync_boot_restore` is `local_only`, so the tab could not run it anyway.
  it('does not ask where there is no desktop runtime at all', async () => {
    isTauriEnvironment.mockReturnValue(false);
    await announceBootRestore();
    expect(takeBootRestore).not.toHaveBeenCalled();
  });

  it('says so when the desktop window has a restore to report', async () => {
    takeBootRestore.mockResolvedValue({ applied: false, version: null, problem: 'disk full' });
    await announceBootRestore();
    expect(takeBootRestore).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledWith(
      'The restore was not applied',
      expect.objectContaining({ description: 'disk full' })
    );
  });
});
