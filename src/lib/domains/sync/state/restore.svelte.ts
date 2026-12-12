// A restore outlives the Sync page: leaving it must not hide that one is running, how it
// ended, or what the next launch did with it.
import { listen } from '$lib/backend';
import { goto } from '$app/navigation';
import { isBrowserClient } from '$lib/domains/mobile/browserShim';
import { warnAndUse } from '$lib/utils/failureToasts';
import { restartApp } from '$lib/utils/restartApp';
import { isTauriEnvironment } from '$lib/utils/tauri';
import { toast } from '$lib/utils/toast';
import { pullSync, takeBootRestore } from '../api/syncApi';
import type { PullResult, RestoreProgress } from '../types';

export const restore = $state<{
  /** Non-null while a restore is running. */
  progress: RestoreProgress | null;
  /** Projects the last download could not find a folder for. */
  unresolved: number;
}>({ progress: null, unresolved: 0 });

export async function runRestore(password: string, version?: number): Promise<PullResult> {
  if (restore.progress) throw new Error('A restore is already running');
  restore.progress = { stage: 'connecting', done: 0, total: 0 };
  let unlisten = () => {};
  try {
    unlisten = await listen<RestoreProgress>('sync-restore://progress', (e) => {
      restore.progress = e.payload;
    });
    const result = await pullSync(password, version);
    restore.unresolved = result.unresolvedCount;
    toast.success(`Version ${result.record.version} is downloaded`, {
      description: 'Restart Portal to finish restoring.',
      duration: 0,
      action: { label: 'Restart now', onClick: () => void restartApp() },
    });
    return result;
  } finally {
    unlisten();
    restore.progress = null;
  }
}

/**
 * Once per launch: a restore that went live, or could not, is said out loud. The desktop
 * window only: `sync_boot_restore` is `local_only` (not on the daemon's `/rpc`, so a browser
 * tab gets "no command"), and a tab must not swallow the notice the desktop is owed.
 */
export async function announceBootRestore(): Promise<void> {
  if (!isTauriEnvironment() || isBrowserClient) return;
  const boot = await takeBootRestore().catch(
    warnAndUse('Could not check on the last restore', null)
  );
  if (!boot) return;
  const viewLogs = { label: 'View logs', onClick: () => void goto('/logs') };
  if (!boot.applied) {
    toast.error('The restore was not applied', {
      description: boot.problem ?? 'Your data is unchanged.',
      action: viewLogs,
    });
  } else if (boot.problem) {
    toast.warning('Restored, with a problem', {
      description: boot.problem,
      duration: 0,
      action: viewLogs,
    });
  } else {
    toast.success(
      boot.version ? `Restored version ${boot.version} from cloud` : 'Restore finished',
      {
        description: 'Your previous data is kept as portal_desktop.db.pre-restore.bak.',
        duration: 0,
      }
    );
  }
}
