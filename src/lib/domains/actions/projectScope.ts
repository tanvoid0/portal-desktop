/**
 * Which runs belong to a project. Action runs carry no project id, so the only link
 * is their working directory, and a fanned-out foreach node runs from
 * `<project>/<cwd>` (not the project root itself).
 */

/**
 * `path` with its `.` and `..` segments resolved and empty ones dropped: forward slashes,
 * case kept. A `..` stops at the root (a drive `D:/`, a share `//host/share/`, or `/`).
 */
export function resolvePath(path: string): string {
  const slashed = path.trim().replace(/\\/g, '/');
  const root = /^(?:\/\/[^/]+\/[^/]+|[A-Za-z]:)?\/?/.exec(slashed)?.[0] ?? '';
  const parts: string[] = [];
  for (const part of slashed.slice(root.length).split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return root + parts.join('/');
}

/** Resolved (see `resolvePath`), no trailing separator, lower-case: Windows paths are case-insensitive. */
function normalizePath(path: string): string {
  return resolvePath(path).replace(/\/+$/, '').toLowerCase();
}

/** True when `workingDirectory` is the project's folder or any folder inside it. */
export function isInsideProject(
  workingDirectory: string | null | undefined,
  projectPath: string | null | undefined
): boolean {
  if (!workingDirectory || !projectPath) return false;
  const dir = normalizePath(workingDirectory);
  const root = normalizePath(projectPath);
  // "/" or "" normalises to nothing: never claim every run for it.
  if (!root || !dir) return false;
  // The separator boundary keeps "d:/proj" from claiming "d:/project2".
  return dir === root || dir.startsWith(`${root}/`);
}

/**
 * True when the run belongs to this project: inside it, and not inside another
 * registered project nested deeper (`D:/repo/apps/web` under `D:/repo`).
 */
export function isProjectRun(
  workingDirectory: string | null | undefined,
  projectPath: string | null | undefined,
  registeredPaths: ReadonlyArray<string | null | undefined>
): boolean {
  if (!isInsideProject(workingDirectory, projectPath)) return false;
  const depth = normalizePath(projectPath!).length;
  // Every match is a prefix of the run's folder, so a longer one is nested in this one.
  return !registeredPaths.some(
    (path) => isInsideProject(workingDirectory, path) && normalizePath(path!).length > depth
  );
}
