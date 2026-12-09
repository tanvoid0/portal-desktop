import { describe, expect, it } from 'vitest';
import type { Task, TaskStatus } from '../types';
import { filterTaskOptions, taskOptions } from './taskOptions';

function task(id: string, title: string, status: TaskStatus = 'pending', day = 1): Task {
  return {
    id,
    title,
    status,
    priority: 'medium',
    createdAt: new Date(2026, 11, day),
    updatedAt: new Date(2026, 11, day),
  };
}

describe('taskOptions', () => {
  it('leads with the title and keeps the id and status as detail', () => {
    const [option] = taskOptions([task('664', 'Fix login', 'in-progress')], undefined, []);
    expect(option).toEqual({
      value: '664',
      title: 'Fix login',
      detail: '#664 · In Progress',
    });
  });

  it('leaves out the task being edited, which cannot depend on itself', () => {
    const options = taskOptions([task('1', 'A'), task('2', 'B')], '1', []);
    expect(options.map((o) => o.value)).toEqual(['2']);
  });

  it('lists open tasks before finished ones, newest first in each group', () => {
    const options = taskOptions(
      [
        task('1', 'old open', 'pending', 1),
        task('2', 'done', 'completed', 9),
        task('3', 'new open', 'in-progress', 5),
        task('4', 'cancelled', 'cancelled', 8),
      ],
      undefined,
      []
    );
    expect(options.map((o) => o.value)).toEqual(['3', '1', '2', '4']);
  });

  it('keeps a stored id whose task is gone, so it can still be removed', () => {
    const options = taskOptions([task('1', 'A')], undefined, ['1', '77']);
    expect(options.at(-1)).toEqual({
      value: '77',
      title: 'Task not found',
      detail: '#77',
      missing: true,
    });
    expect(options).toHaveLength(2);
  });

  it('shows a stored link from the task to itself, so it can be removed', () => {
    const options = taskOptions([task('5', 'Me'), task('6', 'Other')], '5', ['5', '6']);
    expect(options.map((o) => o.value)).toEqual(['6', '5']);
    expect(options.at(-1)).toMatchObject({ value: '5', title: 'This task', missing: true });
  });

  it('does not offer what the sibling field already holds, unless it is chosen here too', () => {
    const tasks = [task('1', 'A'), task('2', 'B'), task('3', 'C')];
    expect(taskOptions(tasks, undefined, [], ['2']).map((o) => o.value)).toEqual(['1', '3']);
    expect(taskOptions(tasks, undefined, ['2'], ['2']).map((o) => o.value)).toContain('2');
  });

  it('never offers a blank row for a task with no title', () => {
    const [option] = taskOptions([task('5', '   ')], undefined, []);
    expect(option.title).toBe('Task #5');
  });
});

describe('filterTaskOptions', () => {
  const options = taskOptions(
    [task('12', 'Write release notes'), task('120', 'Fix cart tax'), task('7', 'Notes cleanup')],
    undefined,
    []
  );

  it('returns everything for an empty query', () => {
    expect(filterTaskOptions(options, '  ')).toHaveLength(3);
  });

  it('matches the title anywhere, ignoring case', () => {
    expect(filterTaskOptions(options, 'NOTES').map((o) => o.value)).toEqual(['12', '7']);
  });

  it('matches an id exactly, with or without the #', () => {
    expect(filterTaskOptions(options, '#12').map((o) => o.value)).toEqual(['12']);
    expect(filterTaskOptions(options, '12').map((o) => o.value)).toEqual(['12']);
  });
});
