import { beforeEach, describe, expect, it, vi } from 'vitest';

const takeBootRestore = vi.hoisted(() => vi.fn());
const isTauriEnvironment = vi.hoisted(() => vi.fn());
const browser = vi.hoisted(() => ({ isBrowserClient: false }));

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/utils/restartApp', () => ({ restartApp: vi.fn() }));
vi.mock('$lib/utils/toast', () => ({
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() },
}));
vi.mock('$lib/utils/tauri', () => ({ isTauriEnvironment }));
vi.mock('$lib/domains/mobile/browserShim', () => browser);
vi.mock('../api/syncApi', () => ({ pullSync: vi.fn(), takeBootRestore }));

const { announceBootRestore } = await import('./restore.svelte');
const { toast } = await import('$lib/utils/toast');

describe('announceBootRestore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isTauriEnvironment.mockReturnValue(true);
    browser.isBrowserClient = false;
  });

  it('does not ask a browser tab: sync_boot_restore is not on /rpc, and the desktop is owed the notice', async () => {
    browser.isBrowserClient = true;
    await announceBootRestore();
    expect(takeBootRestore).not.toHaveBeenCalled();
  });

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
