/** The unified run list: action runs, pipeline runs and releases as one RunSummary[]. */
import { invoke, listen } from '$lib/backend';
import type { RunSummary } from './types';

export const getRecentRuns = (limit: number) => invoke<RunSummary[]>('get_recent_runs', { limit });

export const getRunningRuns = () => invoke<RunSummary[]>('get_running_runs');

/** Call `cb` (at most ~1/s, trailing) whenever a pipeline run reports progress.
 *  Returns the unsubscribe function. */
export function onRunUpdates(cb: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unlisten = listen('pipeline-execution-update', () => {
    timer ??= setTimeout(() => {
      timer = null;
      cb();
    }, 1000);
  });
  return () => {
    if (timer) clearTimeout(timer);
    void unlisten.then((fn) => fn());
  };
}
