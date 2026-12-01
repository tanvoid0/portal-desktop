import { relaunch } from '@tauri-apps/plugin-process';
import { toast } from '$lib/utils/toast';

/** Restart Portal. A button's `onclick` has nowhere to put a rejection, so it is reported here. */
export async function restartApp(): Promise<void> {
  try {
    await relaunch();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    toast.error('Could not restart Portal', `Close the window and open it again. ${reason}`);
  }
}
