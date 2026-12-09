import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TaskStatus } from '../types';

const mocks = vi.hoisted(() => ({
  getTask: vi.fn(),
  updateTask: vi.fn(),
  toasts: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn() },
}));

vi.mock('../services/tauriTaskService', () => ({
  tauriTaskService: { getTask: mocks.getTask, updateTask: mocks.updateTask },
}));
vi.mock('../api/taskApi', () => ({ fetchAllTasks: vi.fn(async () => []) }));
vi.mock('$lib/domains/shared/query', () => ({
  queryClient: { setQueryData: vi.fn() },
  invalidateDashboardOverview: vi.fn(),
  queryKeys: { tasks: { all: ['tasks'] } },
}));
vi.mock('../queries/invalidateTasks', () => ({ invalidateTaskCaches: vi.fn() }));
vi.mock('$lib/utils/toast', () => ({ toastActions: mocks.toasts }));

import { taskUi } from '../state/taskUi.svelte';
import { taskActions } from './taskStore';

function task(status: TaskStatus, extra: Partial<Task> = {}): Task {
  return {
    id: '1',
    title: 'Fix login',
    status,
    priority: 'medium',
    createdAt: new Date(2026, 11, 1),
    updatedAt: new Date(2026, 11, 1),
    ...extra,
  };
}

/** The Undo action of the last "Moved to ..." toast. */
function undoOfLastToast(): (() => void) | undefined {
  const call = mocks.toasts.info.mock.calls.at(-1);
  return call?.[2]?.action?.onClick;
}

/** Moves `before` to `after`'s status the way the board does. */
async function move(before: Task, after: Task) {
  taskUi.setTasks([before]);
  mocks.updateTask.mockResolvedValueOnce(after);
  await taskActions.setTaskStatus(before.id, after.status);
}

beforeEach(() => {
  vi.clearAllMocks();
  taskUi.setTasks([]);
});

describe('setTaskStatus announcement', () => {
  it('says where the card went and offers Undo', async () => {
    await move(task('pending'), task('in-progress'));
    expect(mocks.toasts.info).toHaveBeenCalledTimes(1);
    expect(mocks.toasts.info.mock.calls[0][0]).toBe('Moved to In Progress');
    expect(undoOfLastToast()).toBeTypeOf('function');
  });

  it('offers no Undo for a move out of Completed, which would return it as done just now', async () => {
    await move(task('completed', { completedAt: new Date(2026, 11, 4) }), task('in-progress'));
    expect(mocks.toasts.info.mock.calls[0][0]).toBe('Moved to In Progress');
    expect(undoOfLastToast()).toBeUndefined();
  });

  it('does not call a subtask moved to Cancelled archived: it stays under its parent', async () => {
    await move(task('pending', { parentId: '9' }), task('cancelled', { parentId: '9' }));
    expect(mocks.toasts.info.mock.calls[0][0]).toBe('Moved to Cancelled');
  });

  it('still says Archive for a parent task moved to Cancelled', async () => {
    await move(task('pending'), task('cancelled'));
    expect(mocks.toasts.info.mock.calls[0][0]).toBe('Moved to Archive');
  });
});

describe('Undo', () => {
  it('puts the old status back while the task is still where the move left it', async () => {
    await move(task('pending'), task('in-progress'));
    const undo = undoOfLastToast()!;
    mocks.getTask.mockResolvedValueOnce(task('in-progress'));
    mocks.updateTask.mockResolvedValueOnce(task('pending'));

    undo();
    await vi.waitFor(() => expect(mocks.updateTask).toHaveBeenCalledTimes(2));

    expect(mocks.updateTask.mock.calls[1]).toEqual(['1', { status: 'pending' }]);
    // The undo is silent: no second "Moved to ..." toast.
    expect(mocks.toasts.info).toHaveBeenCalledTimes(1);
  });

  it('leaves a newer move alone instead of overwriting it', async () => {
    await move(task('pending'), task('in-progress'));
    const undo = undoOfLastToast()!;
    // Moved again, to Completed, since the first toast.
    mocks.getTask.mockResolvedValueOnce(task('completed', { completedAt: new Date() }));

    undo();
    await vi.waitFor(() => expect(mocks.toasts.info).toHaveBeenCalledTimes(2));

    expect(mocks.toasts.info.mock.calls[1][0]).toBe('Task changed since; not undone');
    expect(mocks.updateTask).toHaveBeenCalledTimes(1);
  });

  it('says so when the task was deleted meanwhile', async () => {
    await move(task('pending'), task('in-progress'));
    const undo = undoOfLastToast()!;
    mocks.getTask.mockResolvedValueOnce(null);

    undo();
    await vi.waitFor(() => expect(mocks.toasts.warning).toHaveBeenCalledTimes(1));

    expect(mocks.updateTask).toHaveBeenCalledTimes(1);
  });

  it('reports a failure to undo', async () => {
    await move(task('pending'), task('in-progress'));
    const undo = undoOfLastToast()!;
    mocks.getTask.mockRejectedValueOnce(new Error('offline'));

    undo();
    await vi.waitFor(() => expect(mocks.toasts.error).toHaveBeenCalledTimes(1));

    expect(mocks.toasts.error.mock.calls[0][1]).toBe('offline');
  });
});
