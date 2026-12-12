import { describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: post,
}));

import { fetchWorkflowPlan, normalizeWorkflowPlan } from './workflowPlan';

/** What `workflow_plan` serializes: camelCase, `external` only when true, cwd null when unset. */
const wire = {
  id: 'mixed',
  steps: [
    {
      id: 'install',
      name: 'install',
      action: 'install',
      item: null,
      dependsOn: [],
      command: '',
      cwd: null,
      env: {},
      longRunning: false,
      external: true,
    },
    {
      id: 'qa-fan:alpha',
      name: 'Fan · alpha',
      action: 'qa-fan',
      item: { var: 'ITEM', value: 'alpha' },
      dependsOn: ['install'],
      command: 'node item.js',
      cwd: 'D:\\demo\\sub',
      env: { ITEM: 'alpha', OWN: '1' },
      longRunning: true,
    },
  ],
};

describe('normalizeWorkflowPlan', () => {
  it('reads the backend shape: item, external, null cwd', () => {
    expect(normalizeWorkflowPlan(wire)).toEqual({
      id: 'mixed',
      steps: [
        {
          id: 'install',
          name: 'install',
          action: 'install',
          item: null,
          dependsOn: [],
          command: '',
          cwd: null,
          env: {},
          longRunning: false,
          external: true,
        },
        {
          id: 'qa-fan:alpha',
          name: 'Fan · alpha',
          action: 'qa-fan',
          item: { var: 'ITEM', value: 'alpha' },
          dependsOn: ['install'],
          command: 'node item.js',
          cwd: 'D:\\demo\\sub',
          env: { ITEM: 'alpha', OWN: '1' },
          longRunning: true,
          external: false,
        },
      ],
    });
  });

  it('falls back to snake_case keys', () => {
    const [node] = normalizeWorkflowPlan({
      id: 'w',
      steps: [{ id: 'a', depends_on: ['x'], long_running: true, command: 'echo' }],
    }).steps;
    expect(node).toMatchObject({
      id: 'a',
      name: 'a',
      action: 'a',
      dependsOn: ['x'],
      longRunning: true,
      cwd: null,
      env: {},
      item: null,
      external: false,
    });
  });

  it('drops an item that is not a var/value pair and stringifies env values', () => {
    const [node] = normalizeWorkflowPlan({
      steps: [{ id: 'a', item: { var: 'X' }, env: { N: 1 } }],
    }).steps;
    expect(node.item).toBeNull();
    expect(node.env).toEqual({ N: '1' });
  });

  it('rejects a result that is not a plan', () => {
    for (const raw of [null, undefined, 'plan', [], {}, { steps: null }, { steps: 'a' }]) {
      expect(() => normalizeWorkflowPlan(raw), String(raw)).toThrow(/plan is unavailable/);
    }
    expect(() => normalizeWorkflowPlan({ steps: [{ name: 'no id' }] })).toThrow(/no id/);
    expect(() => normalizeWorkflowPlan({ steps: [null] })).toThrow(/no id/);
  });
});

describe('fetchWorkflowPlan', () => {
  it('posts the project and workflow ids and normalizes the answer', async () => {
    post.mockResolvedValueOnce(wire);
    const plan = await fetchWorkflowPlan(7, 'mixed');
    expect(post).toHaveBeenCalledWith('workflow_plan', { projectId: 7, workflowId: 'mixed' });
    expect(plan.steps.map((s) => s.id)).toEqual(['install', 'qa-fan:alpha']);
  });

  it('lets the backend error through, and rejects the null a browser build returns', async () => {
    post.mockRejectedValueOnce(new Error('foreach items_file x: lists no items'));
    await expect(fetchWorkflowPlan(7, 'mixed')).rejects.toThrow('lists no items');

    post.mockResolvedValueOnce(null);
    await expect(fetchWorkflowPlan(7, 'mixed')).rejects.toThrow(/plan is unavailable/);
  });
});
