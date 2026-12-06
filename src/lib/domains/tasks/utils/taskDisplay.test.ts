import { describe, expect, it } from 'vitest';
import { taskStatusToggleLabel } from './taskDisplay';

describe('taskStatusToggleLabel', () => {
  it('names the task and its status the way the rest of the app labels it', () => {
    expect(taskStatusToggleLabel('Fix login', 'in-progress')).toBe(
      'Toggle task status: Fix login (In Progress)'
    );
    expect(taskStatusToggleLabel('Fix login', 'pending')).toBe(
      'Toggle task status: Fix login (To Do)'
    );
  });

  it('keeps the Kanban card wording as its prefix, so one name finds both views', () => {
    expect(taskStatusToggleLabel('x', 'completed').startsWith('Toggle task status')).toBe(true);
  });

  it('tells two rows apart by their titles', () => {
    expect(taskStatusToggleLabel('A', 'pending')).not.toBe(taskStatusToggleLabel('B', 'pending'));
  });
});
