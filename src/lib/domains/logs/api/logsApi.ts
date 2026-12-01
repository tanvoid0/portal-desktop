// Not `invokeClient`: it logs failures, and a failing log read must not add lines.
import { tauriInvoke } from '$lib/utils/tauri';
import type { LogSnapshot } from '../types';

/** Lines at or after the `after` cursor; 0 for everything the app still holds. */
export function getAppLogs(after: number): Promise<LogSnapshot> {
  return tauriInvoke<LogSnapshot>('get_app_logs', { after });
}
