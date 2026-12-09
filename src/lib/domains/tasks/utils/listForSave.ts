/**
 * A list field (tags, blocked by, blocks) as the save request carries it. `undefined`
 * means "leave as it is", so a task that is being edited always sends its list, empty
 * included: otherwise removing the last tag or dependency would report "Task updated"
 * and change nothing. A new task has nothing to leave alone, so an empty list stays unset.
 */
export function listForSave<T>(list: readonly T[], editing: boolean): T[] | undefined {
  return editing || list.length > 0 ? [...list] : undefined;
}
