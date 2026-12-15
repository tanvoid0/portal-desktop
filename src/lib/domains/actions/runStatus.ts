/**
 * How a run's status reads on screen. The wire keeps `cancelled` (the MCP client encodes it);
 * the backend records a user's Stop as `cancelled` with no error, which the run APIs report as
 * "Stopped by user". The screen says "stopped" for that, and keeps "cancelled" for a run that
 * ended that way with a reason of its own.
 */

/** The error text the backend gives a run the user stopped. */
export const STOPPED_BY_USER = 'Stopped by user';

type RunLike = { status: string; error?: string | null };

export function isStoppedRun(run: RunLike): boolean {
  return run.status === 'cancelled' && (!run.error || run.error === STOPPED_BY_USER);
}

/** The status to show and to feed the status icon / colour helpers: `stopped`, else as recorded. */
export function runDisplayStatus(run: RunLike): string {
  return isStoppedRun(run) ? 'stopped' : run.status;
}

/** The status as a word in a sentence ("Last run: stopped, 1m 1s"). */
export function runStatusWord(run: RunLike): string {
  const status = runDisplayStatus(run);
  return status === 'success' ? 'succeeded' : status;
}
