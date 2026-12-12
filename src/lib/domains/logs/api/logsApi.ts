// `invoke` deliberately does not log a failure of `get_app_logs`: a failing log
// read must not add lines to the log being read. See `$lib/backend`.
import { invoke } from '$lib/backend';
import type { LogSnapshot } from '../types';

/** Lines at or after the `after` cursor; 0 for everything the app still holds. */
export function getAppLogs(after: number): Promise<LogSnapshot> {
  return invoke<LogSnapshot>('get_app_logs', { after });
}
