/**
 * Which project's terminal the details page has opened, after the page shows `tab` of `projectId`.
 *
 * A tab's content is mounted while it is hidden, and the terminal starts a shell in the project
 * folder when it mounts, which then holds the folder (QA-208). So it mounts on the first visit to
 * its tab and stays, so the shell survives tab switches. One page instance serves every project,
 * so opening it for one project and then moving to another must forget it: coming back to the first
 * project's overview must not start its shell.
 */
export function terminalOpenedAfter(
  opened: string | null,
  tab: string,
  projectId: string | null
): string | null {
  if (tab === 'terminal') return projectId;
  return opened === projectId ? opened : null;
}
