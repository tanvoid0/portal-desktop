import { describe, expect, it } from 'vitest';
import { taskStatusToggleLabel } from './taskDisplay';

describe('taskStatusToggleLabel', () => {
  it('says where the task goes, which task it is and where it is now', () => {
    expect(taskStatusToggleLabel('Fix login', 'in-progress')).toBe(
      'Move to Completed: Fix login (currently In Progress)'
    );
    expect(taskStatusToggleLabel('Fix login', 'pending')).toBe(
      'Move to In Progress: Fix login (currently To Do)'
    );
  });

  it('names the result for every status, wrapping from the last back to To Do', () => {
    expect(taskStatusToggleLabel('x', 'completed')).toContain('Move to Cancelled');
    expect(taskStatusToggleLabel('x', 'cancelled')).toContain('Move to To Do');
  });

  it('never calls the control a toggle, which implies two states', () => {
    for (const status of ['pending', 'in-progress', 'completed', 'cancelled']) {
      expect(taskStatusToggleLabel('x', status).toLowerCase()).not.toContain('toggle');
    }
  });

  it('tells two rows apart by their titles', () => {
    expect(taskStatusToggleLabel('A', 'pending')).not.toBe(taskStatusToggleLabel('B', 'pending'));
  });
});
