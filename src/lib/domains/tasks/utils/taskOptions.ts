/**
 * Options for the task picker (dependencies), so nobody has to type a task id. A task
 * id is internal and no card shows it, so each option leads with the title and keeps
 * the id as a small detail for the one place that does (the detail page breadcrumb).
 */
import { taskStatusLabel, type Task } from '../types';

export interface TaskOption {
  /** The task id, as stored in `blockedBy` / `blocks`. */
  value: string;
  title: string;
  /** `#<id> · <status>`. */
  detail: string;
  /** The stored id points at no task (deleted since), or at the task itself. Kept so it can be removed. */
  missing?: boolean;
}

const isOpen = (t: Pick<Task, 'status'>) => t.status !== 'completed' && t.status !== 'cancelled';

/**
 * One option per task except `excludeId` (a task cannot depend on itself) and `taken`
 * (already chosen in the sibling field, so one task is not both blocking and blocked by
 * this one), open tasks first and newest first within each group. A chosen id that must
 * still show, so it can be removed, is never hidden: ids in `selected` that match no
 * task come last as "Task not found", and a stored link from the task to itself (the old
 * id textarea allowed it) as "This task".
 */
export function taskOptions(
  tasks: readonly Task[],
  excludeId: string | undefined,
  selected: readonly string[],
  taken: readonly string[] = []
): TaskOption[] {
  const options = tasks
    .filter((t) => t.id !== excludeId && (!taken.includes(t.id) || selected.includes(t.id)))
    .sort(
      (a, b) =>
        Number(isOpen(b)) - Number(isOpen(a)) || b.updatedAt.getTime() - a.updatedAt.getTime()
    )
    .map((t) => ({
      value: t.id,
      title: t.title.trim() || `Task #${t.id}`,
      detail: `#${t.id} · ${taskStatusLabel(t.status)}`,
    }));

  const known = new Set(tasks.map((t) => t.id));
  const stale = selected
    .filter((id) => id === excludeId || !known.has(id))
    .map((id) => ({
      value: id,
      title: id === excludeId ? 'This task' : 'Task not found',
      detail: id === excludeId ? `#${id} · cannot depend on itself` : `#${id}`,
      missing: true,
    }));

  return [...options, ...stale];
}

/** Options whose title or id contains `query` (case-insensitive; a leading `#` is ignored). */
export function filterTaskOptions(options: readonly TaskOption[], query: string): TaskOption[] {
  const q = query.trim().replace(/^#/, '').toLowerCase();
  if (!q) return [...options];
  return options.filter((o) => o.title.toLowerCase().includes(q) || o.value.toLowerCase() === q);
}
