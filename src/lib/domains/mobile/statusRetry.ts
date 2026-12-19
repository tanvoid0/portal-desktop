import { isBackendError } from '$lib/backend';

/** Waits between tries while the backend is coming up: about 7s in all. */
export const STARTUP_BACKOFF_MS: readonly number[] = [250, 500, 1000, 2000, 3000];

/**
 * Whether a failed first call looks like the backend still starting (a 503, a
 * refused connection, a socket not open yet) rather than being absent or refusing
 * us. `backend_down` is the dev server saying nothing is running, so it is not
 * waited on: the waiting screen is the right answer at once.
 */
export function isStartingFailure(error: unknown): boolean {
  if (!isBackendError(error)) return true;
  return error.code === 'starting' || error.code === 'unreachable';
}

/**
 * Runs `attempt`, retrying quietly with backoff while it fails like a backend that
 * is starting. Returns the result, or throws the last error once the window is
 * used up (or at once for any other failure) so the caller can show and log it.
 */
export async function retryWhileStarting<T>(
  attempt: () => Promise<T>,
  delays: readonly number[] = STARTUP_BACKOFF_MS,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await attempt();
    } catch (error) {
      if (i >= delays.length || !isStartingFailure(error)) throw error;
      await sleep(delays[i]);
    }
  }
}
