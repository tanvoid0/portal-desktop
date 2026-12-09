import { taskStatusLabel, type Task, type TaskStatus } from '../types';

/** The order the status buttons step through; after the last one it wraps to the first. */
export const STATUS_CYCLE: readonly TaskStatus[] = [
  'pending',
  'in-progress',
  'completed',
  'cancelled',
];

/** The status one press of a task's status button moves it to. An unknown status starts the cycle over. */
export function nextTaskStatus(status: string): TaskStatus {
  const index = STATUS_CYCLE.indexOf(status as TaskStatus);
  return STATUS_CYCLE[(index + 1) % STATUS_CYCLE.length];
}

/** Button text that names the result of pressing it, e.g. "Move to In Progress". */
export function moveToNextLabel(status: string): string {
  return `Move to ${taskStatusLabel(nextTaskStatus(status))}`;
}

export interface StatusMoveNotice {
  title: string;
  description: string;
  /** How long the toast stays up, ms. */
  duration: number;
  /**
   * Whether the toast may offer Undo. Not for a move out of Completed: the backend clears
   * `completed_at` on the way out and stamps "now" on the way back in, so Undo would
   * return the task as completed just now (top of Done, on the board for 7 more days).
   */
  undoable: boolean;
}

/**
 * What to tell the user after a task changed status, so a move is never silent: the
 * card may land in a column that is scrolled out of view, or off the board in Archive.
 * `null` when the status did not change. `wasArchived` / `isArchived` say whether the
 * task was / is filed under Archive (cancelled, or completed a week ago), which takes
 * it off the board.
 */
export function statusMoveNotice(
  before: Pick<Task, 'status'>,
  after: Pick<Task, 'title' | 'status'>,
  wasArchived: boolean,
  isArchived: boolean
): StatusMoveNotice | null {
  if (before.status === after.status) return null;
  const status = taskStatusLabel(after.status);
  const undoable = before.status !== 'completed';
  if (!wasArchived && isArchived) {
    return {
      title: 'Moved to Archive',
      description: `"${after.title}" is ${status.toLowerCase()}. Find it under Archive in the project list.`,
      duration: 10_000,
      undoable,
    };
  }
  return {
    title: `Moved to ${status}`,
    description: `"${after.title}"`,
    duration: 6_000,
    undoable,
  };
}

/**
 * What an Undo may do. It puts the old status back only while the task is still in the
 * status the move left it in; if it moved again since, restoring would silently
 * overwrite the newer move (and its completion time).
 */
export function undoOutcome(
  current: Pick<Task, 'status'> | null | undefined,
  moved: Pick<Task, 'status'>
): 'undo' | 'changed' | 'gone' {
  if (!current) return 'gone';
  return current.status === moved.status ? 'undo' : 'changed';
}
