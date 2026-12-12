import { beforeEach, describe, expect, it, vi } from 'vitest';

const takeBootRestore = vi.hoisted(() => vi.fn());
const can = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/utils/restartApp', () => ({ restartApp: vi.fn() }));
vi.mock('$lib/utils/toast', () => ({
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() },
}));
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  backend: {
    get kind() {
      return 'ipc' as const;
    },
    can,
  },
}));
vi.mock('../api/syncApi', () => ({ pullSync: vi.fn(), takeBootRestore }));

const { announceBootRestore } = await import('./restore.svelte');
const { toast } = await import('$lib/utils/toast');

describe('announceBootRestore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    can.mockReturnValue(true);
  });

  // `sync_boot_restore` is `#[rpc(local_only)]`, so a browser tab could not run
  // it: `backend.can()` is the one rule the UI asks (ADR-0001 Part 3 §2).
  it('does not ask where the command is out of reach', async () => {
    can.mockReturnValue(false);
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
