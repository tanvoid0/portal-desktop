import { describe, expect, it } from 'vitest';
import { openTaskCount, taskBadgeTitle } from './taskCounts';

describe('openTaskCount', () => {
  it('leaves archived tasks out, so it matches "All projects" on the Tasks page', () => {
    expect(openTaskCount({ total: 96, archived: 52 })).toBe(44);
  });

  it('is the total when nothing is archived or the backend does not say', () => {
    expect(openTaskCount({ total: 5 })).toBe(5);
    expect(openTaskCount({ total: 5, archived: 0 })).toBe(5);
  });

  it('is zero for no stats, and never negative', () => {
    expect(openTaskCount(undefined)).toBe(0);
    expect(openTaskCount({ total: 2, archived: 9 })).toBe(0);
  });
});

describe('taskBadgeTitle', () => {
  it('names the difference instead of leaving it to be worked out', () => {
    expect(taskBadgeTitle({ total: 96, archived: 52 })).toBe('44 open tasks (52 more in Archive)');
  });

  it('stays short when there is no archive', () => {
    expect(taskBadgeTitle({ total: 3 })).toBe('3 open tasks');
  });

  it('says "1 open task", not "1 open tasks"', () => {
    expect(taskBadgeTitle({ total: 1 })).toBe('1 open task');
    expect(taskBadgeTitle({ total: 53, archived: 52 })).toBe('1 open task (52 more in Archive)');
  });
});
