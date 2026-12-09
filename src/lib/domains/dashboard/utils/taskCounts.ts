/**
 * One definition of "how many tasks" for the sidebar badge and Overview, so they match
 * the Tasks page (QA-291). That page keeps cancelled tasks, and ones completed more
 * than a week ago, in Archive and counts only the rest ("All projects"). The backend's
 * `total` counts every task, archived included, which is why the three used to disagree
 * (96 vs 44, the other 52 being archived).
 */

export interface TaskCountStats {
  /** Every task without a parent, archived or not. */
  total?: number;
  /** Of `total`, the ones the Tasks page shows under Archive. */
  archived?: number;
}

/** Tasks on the Tasks board: what is not archived. */
export function openTaskCount(stats: TaskCountStats | null | undefined): number {
  return Math.max(0, (stats?.total ?? 0) - (stats?.archived ?? 0));
}

export const OPEN_TASKS_HINT =
  'On the Tasks board: to do, in progress, and completed in the last 7 days. The same number as "All projects" on the Tasks page.';

export const ARCHIVED_TASKS_HINT =
  'Cancelled, or completed more than 7 days ago. Listed under Archive on the Tasks page.';

export const COMPLETED_TASKS_HINT = 'Tasks ever completed, archived ones included.';

/** Tooltip for the sidebar Tasks badge, which shows the open count. */
export function taskBadgeTitle(stats: TaskCountStats | null | undefined): string {
  const open = openTaskCount(stats);
  const archived = stats?.archived ?? 0;
  const label = `${open} open ${open === 1 ? 'task' : 'tasks'}`;
  return archived > 0 ? `${label} (${archived} more in Archive)` : label;
}
