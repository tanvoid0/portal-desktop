import type { RunSummary } from './types';

/** Slashes unified, no trailing one; a Windows path (drive letter or backslashes) ignores case. */
export function folderKey(path: string | null | undefined): string {
  const raw = path ?? '';
  const unified = raw.replaceAll('\\', '/').replace(/\/+$/, '');
  return /^[a-z]:/i.test(raw) || raw.includes('\\') ? unified.toLowerCase() : unified;
}

/**
 * Whether a failed run is out of date: a later run of the same command in the same folder
 * succeeded, from anywhere (the Actions tab, a terminal, an MCP client). False when the
 * failed run is not in `runs` — there is nothing to compare it with.
 */
export function isSupersededRun(failedId: string, runs: ReadonlyArray<RunSummary>): boolean {
  const failed = runs.find((r) => r.id === failedId);
  if (!failed) return false;
  const started = Date.parse(failed.startedAt);
  const folder = folderKey(failed.workingDirectory);
  return runs.some(
    (r) =>
      r.id !== failed.id &&
      r.kind === failed.kind &&
      r.status === 'success' &&
      r.title.trim() === failed.title.trim() &&
      folderKey(r.workingDirectory) === folder &&
      Date.parse(r.startedAt) > started
  );
}
