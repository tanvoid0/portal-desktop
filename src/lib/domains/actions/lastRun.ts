import type { RunSummary } from './types';
import { folderKey } from './supersededRun';

const ACTIVE = new Set(['pending', 'queued', 'running']);

/**
 * The newest finished action run of one of `commands` in `folder`, for a row that shows how it
 * last went. `runs` is the run list, newest first.
 */
export function lastFinishedRun(
  runs: ReadonlyArray<RunSummary>,
  commands: ReadonlySet<string>,
  folder: string
): RunSummary | undefined {
  const where = folderKey(folder);
  return runs.find(
    (r) =>
      r.kind === 'action' &&
      !ACTIVE.has(r.status) &&
      !!r.finishedAt &&
      commands.has(r.title.trim()) &&
      folderKey(r.workingDirectory) === where
  );
}
