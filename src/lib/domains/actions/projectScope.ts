/**
 * Which runs belong to a project. Action runs carry no project id, so the only link
 * is their working directory, and a fanned-out foreach node runs from
 * `<project>/<cwd>` (not the project root itself).
 */

/** Forward slashes, no trailing separator, lower-case: Windows paths are case-insensitive. */
function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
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
