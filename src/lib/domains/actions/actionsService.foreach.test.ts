import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '$lib/domains/projects/types';
import type { ActionCatalog } from './resolver';
import type { WorkflowPlan, WorkflowPlanNode } from './types';

const h = vi.hoisted(() => ({
  plan: vi.fn(),
  executeScript: vi.fn(),
  getExecution: vi.fn(),
  catalog: null as unknown,
}));

vi.mock('./workflowPlan', () => ({ fetchWorkflowPlan: h.plan }));
vi.mock('$lib/domains/scripts/services/scriptExecutionService', () => ({
  scriptExecutionService: {
    executeScript: h.executeScript,
    getExecution: h.getExecution,
    recordInteractive: vi.fn(),
  },
}));
vi.mock('./resolver', () => ({
  resolveProjectCatalog: async () => h.catalog,
  resolveDirectoryCatalog: async () => h.catalog,
}));
vi.mock('./adapters/githubAdapter', () => ({
  listGitHubActions: async () => ({ actions: [], workflows: [], warnings: [] }),
  runGitHubWorkflow: vi.fn(),
}));
vi.mock('./adapters/n8nAdapter', () => ({
  listN8nActions: async () => ({ actions: [], workflows: [], warnings: [] }),
  runN8nAction: vi.fn(),
}));
vi.mock('./profile', () => ({
  profileFromProject: (p: Project) => ({
    name: 'demo',
    path: p.path,
    packageManager: 'pnpm',
    frameworks: [],
  }),
  profileFromDirectory: (cwd: string) => ({
    name: 'dir',
    path: cwd,
    packageManager: 'npm',
    frameworks: [],
  }),
  profileVariables: (p: { path: string }) => ({ PROJECT_PATH: p.path }),
}));
vi.mock('./failure', () => ({ toFailure: () => null }));
vi.mock('$lib/domains/shared', () => ({
  logger: {
    createScoped: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }),
  },
}));
vi.mock('$lib/domains/shared/utils', () => ({ generateId: () => 'run-1' }));
vi.mock('$lib/domains/shared/query', () => ({ queryClient: { invalidateQueries: vi.fn() } }));
vi.mock('$lib/domains/automation/utils/automationContext', () => ({
  createAutomationContext: vi.fn(),
}));

import { actionsService } from './actionsService';

const ITEMS = ['alpha', 'beta', 'gamma'];
const project = { id: '7', path: 'D:/demo', name: 'demo' } as unknown as Project;

function node(over: Partial<WorkflowPlanNode> & Pick<WorkflowPlanNode, 'id' | 'action'>) {
  return {
    name: over.id,
    dependsOn: [],
    command: 'echo',
    cwd: null,
    env: {},
    longRunning: false,
    item: null,
    external: false,
    ...over,
  } satisfies WorkflowPlanNode;
}

/** What the backend returns for `prep` then `qa-fan` fanned out over ITEMS (`as: WHO`). */
function fanPlan(): WorkflowPlan {
  return {
    id: 'fan',
    steps: [
      node({ id: 'prep', action: 'prep', name: 'Prep', command: 'echo prep' }),
      ...ITEMS.map((value) =>
        node({
          id: `qa-fan:${value}`,
          action: 'qa-fan',
          name: `Fan · ${value}`,
          command: 'node item.js',
          dependsOn: ['prep'],
          cwd: 'D:/demo/tools',
          env: { ITEM: value, KEEP: 'yes' },
          item: { var: 'ITEM', value },
        })
      ),
      node({
        id: 'ship',
        action: 'ship',
        name: 'Ship',
        command: 'echo ship',
        dependsOn: ITEMS.map((v) => `qa-fan:${v}`),
      }),
    ],
  };
}

/** `install` and `build` are catalog actions the file does not define: external nodes. */
function mixedPlan(): WorkflowPlan {
  const fan = fanPlan().steps.filter((n) => n.action === 'qa-fan');
  return {
    id: 'mixed',
    steps: [
      node({ id: 'install', action: 'install', command: '', external: true }),
      ...fan.map((n) => ({ ...n, dependsOn: ['install'] })),
      node({
        id: 'build',
        action: 'build',
        command: '',
        external: true,
        dependsOn: fan.map((n) => n.id),
      }),
    ],
  };
}

function catalog(): ActionCatalog {
  const action = (id: string, command: string) => ({
    id,
    name: id,
    source: 'file' as const,
    runner: 'local' as const,
    command,
  });
  return {
    profile: { name: 'demo', path: 'D:/demo', packageManager: 'pnpm', frameworks: [] },
    actions: [
      action('prep', 'echo prep'),
      action('qa-fan', 'node item.js'),
      action('ship', 'echo ship'),
      // Catalog actions the file does not define (defaults).
      { ...action('install', 'pnpm install'), source: 'local' as const },
      { ...action('build', 'pnpm build'), source: 'local' as const },
    ],
    workflows: [
      {
        id: 'fan',
        name: 'Fan',
        source: 'file',
        runner: 'local',
        steps: [
          { action: 'prep' },
          { action: 'qa-fan', needs: ['prep'], foreach: { items: ITEMS } },
          { action: 'ship', needs: ['qa-fan'] },
        ],
      },
      {
        id: 'mixed',
        name: 'Mixed',
        source: 'file',
        runner: 'local',
        steps: [
          { action: 'install' },
          { action: 'qa-fan', needs: ['install'], foreach: { items: ITEMS } },
          { action: 'build', needs: ['qa-fan'] },
        ],
      },
      {
        id: 'plain',
        name: 'Plain',
        source: 'file',
        runner: 'local',
        steps: [{ action: 'prep' }, { action: 'ship', needs: ['prep'] }],
      },
    ],
    warnings: [],
  };
}

const sent = () => h.executeScript.mock.calls.map(([req]) => req);

beforeEach(() => {
  vi.clearAllMocks();
  h.catalog = catalog();
  h.plan.mockResolvedValue(fanPlan());
  let n = 0;
  h.executeScript.mockImplementation(async () => `exec-${++n}`);
  h.getExecution.mockResolvedValue({ status: 'success', exitCode: 0, output: '' });
});

describe('workflow with foreach (QA-199)', () => {
  it('previews one step per item, ordered after its needs, each carrying its item', async () => {
    const preview = await actionsService.preview('fan', { project });

    expect(h.plan).toHaveBeenCalledWith(7, 'fan');
    expect(preview.errors).toEqual([]);
    expect(preview.ready).toBe(true);
    expect(preview.steps.map((s) => s.id)).toEqual([
      'prep',
      'qa-fan:alpha',
      'qa-fan:beta',
      'qa-fan:gamma',
      'ship',
    ]);
    expect(preview.steps.map((s) => s.name).slice(1, 4)).toEqual(ITEMS.map((v) => `Fan · ${v}`));
    expect(preview.steps[2]).toMatchObject({
      dependsOn: ['prep'],
      item: { var: 'ITEM', value: 'beta' },
    });
    expect(preview.steps[4].dependsOn).toEqual(ITEMS.map((v) => `qa-fan:${v}`));
    expect(preview.steps[0]).not.toHaveProperty('item');
  });

  it('runs once per item with the item in env and in parameters', async () => {
    const result = await actionsService.run('fan', { project });

    expect(h.plan).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(true);
    expect(result.steps.map((s) => s.actionId)).toEqual([
      'prep',
      'qa-fan:alpha',
      'qa-fan:beta',
      'qa-fan:gamma',
      'ship',
    ]);
    const calls = sent();
    expect(calls).toHaveLength(5);

    const fans = calls.filter((c) => c.command === 'node item.js');
    expect(fans.map((c) => c.env.ITEM)).toEqual(ITEMS);
    for (const [i, call] of fans.entries()) {
      expect(call.env).toEqual({ CI: 'true', ITEM: ITEMS[i], KEEP: 'yes' });
      expect(call.parameters).toEqual({ PROJECT_PATH: 'D:/demo', ITEM: ITEMS[i] });
      expect(call.workingDirectory).toBe('D:/demo/tools');
      expect(call.workflowId).toBe('fan');
      expect(call.stepId).toBe(`qa-fan:${ITEMS[i]}`);
    }

    // A step with no item or cwd of its own keeps the plain behaviour.
    expect(calls[0]).toMatchObject({
      command: 'echo prep',
      env: { CI: 'true' },
      parameters: { PROJECT_PATH: 'D:/demo' },
      workingDirectory: 'D:/demo',
    });
  });

  it('puts the item under the `as` variable name', async () => {
    const plan = fanPlan();
    for (const n of plan.steps) {
      if (n.item) n.item.var = 'WHO';
    }
    h.plan.mockResolvedValue(plan);

    await actionsService.run('fan', { project });

    expect(sent()[1].parameters).toEqual({ PROJECT_PATH: 'D:/demo', WHO: 'alpha' });
  });

  it('`only` names source actions and selects every node of them', async () => {
    const preview = await actionsService.preview('fan', { project, only: ['qa-fan'] });
    expect(preview.steps.map((s) => s.id)).toEqual(ITEMS.map((v) => `qa-fan:${v}`));
    expect(preview.steps.every((s) => s.dependsOn.length === 0)).toBe(true);

    const result = await actionsService.run('fan', { project, only: ['qa-fan', 'ship'] });
    expect(result.success).toBe(true);
    expect(sent().map((c) => c.command)).toEqual([
      'node item.js',
      'node item.js',
      'node item.js',
      'echo ship',
    ]);
    expect(sent().map((c) => c.stepId)).toEqual([
      'qa-fan:alpha',
      'qa-fan:beta',
      'qa-fan:gamma',
      'ship',
    ]);
  });

  it('stops at the first failing item like any other step', async () => {
    h.getExecution.mockResolvedValueOnce({ status: 'success', exitCode: 0, output: '' });
    h.getExecution.mockResolvedValueOnce({ status: 'failed', exitCode: 2, output: 'boom' });

    const result = await actionsService.run('fan', { project });

    expect(result.success).toBe(false);
    expect(sent()).toHaveLength(2);
    expect(result.steps.map((s) => [s.actionId, s.status])).toEqual([
      ['prep', 'success'],
      ['qa-fan:alpha', 'failed'],
    ]);
  });

  it('refuses a run from a directory: no project, no plan, nothing runs', async () => {
    const result = await actionsService.run('fan', { cwd: 'D:/demo' });

    expect(result.success).toBe(false);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({ actionId: 'fan', status: 'failed' });
    expect(result.steps[0].error).toMatch(/foreach/);
    expect(h.plan).not.toHaveBeenCalled();
    expect(h.executeScript).not.toHaveBeenCalled();

    const preview = await actionsService.preview('fan', { cwd: 'D:/demo' });
    expect(preview.ready).toBe(false);
    expect(preview.steps).toEqual([]);
    expect(preview.errors[0]).toMatch(/foreach/);
  });

  it('refuses when the backend cannot plan it (missing items_file), with its message', async () => {
    h.plan.mockRejectedValue(new Error('foreach items_file D:/demo/apps.txt: lists no items'));

    const result = await actionsService.run('fan', { project });
    expect(result.success).toBe(false);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].status).toBe('failed');
    expect(result.steps[0].error).toMatch(/Cannot expand workflow "fan".*lists no items/);
    expect(h.executeScript).not.toHaveBeenCalled();

    const preview = await actionsService.preview('fan', { project });
    expect(preview.ready).toBe(false);
    expect(preview.steps).toEqual([]);
    expect(preview.errors[0]).toMatch(/lists no items/);
  });

  it('leaves a workflow without foreach alone: no plan call, same run as before', async () => {
    const preview = await actionsService.preview('plain', { project });
    expect(preview.steps.map((s) => s.id)).toEqual(['prep', 'ship']);
    expect(preview.steps[1].dependsOn).toEqual(['prep']);

    const result = await actionsService.run('plain', { project });
    expect(result.success).toBe(true);
    expect(sent()).toHaveLength(2);
    expect(sent()[0]).toMatchObject({
      command: 'echo prep',
      env: { CI: 'true' },
      parameters: { PROJECT_PATH: 'D:/demo' },
      workingDirectory: 'D:/demo',
    });

    await actionsService.run('prep', { project });
    await actionsService.run('plain', { cwd: 'D:/demo' });
    expect(h.plan).not.toHaveBeenCalled();
  });

  it('starts a catalog action in its own cwd with its env, in a plain run and a plain workflow (QA-327)', async () => {
    const where = {
      id: 'where',
      name: 'where',
      source: 'file' as const,
      runner: 'local' as const,
      command: 'node where.js',
      cwd: 'D:/demo/server',
      env: { FOO: 'bar' },
    };
    const base = catalog();
    h.catalog = {
      ...base,
      actions: [...base.actions, where],
      workflows: [
        ...base.workflows,
        {
          id: 'w',
          name: 'W',
          source: 'file',
          runner: 'local',
          steps: [{ action: 'prep' }, { action: 'where', needs: ['prep'] }],
        },
      ],
    };

    await actionsService.run('where', { project });
    await actionsService.run('w', { project });

    const [single, prep, inWorkflow] = sent();
    for (const call of [single, inWorkflow]) {
      expect(call).toMatchObject({
        command: 'node where.js',
        workingDirectory: 'D:/demo/server',
        env: { CI: 'true', FOO: 'bar' },
      });
    }
    // An action without them still starts in the project, with CI only.
    expect(prep).toMatchObject({ workingDirectory: 'D:/demo', env: { CI: 'true' } });
    expect(h.plan).not.toHaveBeenCalled();
  });

  it('runs an external step from the catalog as-is and fans out the rest', async () => {
    h.plan.mockResolvedValue(mixedPlan());

    const preview = await actionsService.preview('mixed', { project });
    expect(preview.errors).toEqual([]);
    expect(preview.steps.map((s) => [s.id, s.command])).toEqual([
      ['install', 'pnpm install'],
      ['qa-fan:alpha', 'node item.js'],
      ['qa-fan:beta', 'node item.js'],
      ['qa-fan:gamma', 'node item.js'],
      ['build', 'pnpm build'],
    ]);
    expect(preview.steps[0]).not.toHaveProperty('item');

    const result = await actionsService.run('mixed', { project });
    expect(result.success).toBe(true);
    const calls = sent();
    expect(calls.map((c) => c.stepId)).toEqual([
      'install',
      'qa-fan:alpha',
      'qa-fan:beta',
      'qa-fan:gamma',
      'build',
    ]);
    // The catalog entries run exactly as in a plain workflow: no derived env, cwd or item.
    for (const external of [calls[0], calls[4]]) {
      expect(external).toMatchObject({
        env: { CI: 'true' },
        parameters: { PROJECT_PATH: 'D:/demo' },
        workingDirectory: 'D:/demo',
      });
    }
    expect([calls[0].command, calls[4].command]).toEqual(['pnpm install', 'pnpm build']);
    expect(calls.slice(1, 4).map((c) => c.env.ITEM)).toEqual(ITEMS);
  });

  it('`only` can pick an external action by its id', async () => {
    h.plan.mockResolvedValue(mixedPlan());

    await actionsService.run('mixed', { project, only: ['install', 'qa-fan'] });

    expect(sent().map((c) => c.stepId)).toEqual([
      'install',
      'qa-fan:alpha',
      'qa-fan:beta',
      'qa-fan:gamma',
    ]);
  });

  it('an external step with no catalog action fails like any unknown action', async () => {
    const plan = mixedPlan();
    plan.steps[0] = node({ id: 'ghost', action: 'ghost', command: '', external: true });
    h.plan.mockResolvedValue(plan);

    const preview = await actionsService.preview('mixed', { project });
    expect(preview.ready).toBe(false);
    expect(preview.errors).toContain('Unknown action: ghost');

    await expect(actionsService.run('mixed', { project })).rejects.toThrow('Unknown action: ghost');
    expect(h.executeScript).not.toHaveBeenCalled();
  });

  it('with stopOnError false the later items still run and the run is failed', async () => {
    h.getExecution.mockResolvedValueOnce({ status: 'success', exitCode: 0, output: '' });
    h.getExecution.mockResolvedValueOnce({ status: 'failed', exitCode: 2, output: 'boom' });

    const result = await actionsService.run('fan', { project, stopOnError: false });

    expect(sent()).toHaveLength(5);
    expect(result.success).toBe(false);
    expect(result.steps.map((s) => [s.actionId, s.status])).toEqual([
      ['prep', 'success'],
      ['qa-fan:alpha', 'failed'],
      ['qa-fan:beta', 'success'],
      ['qa-fan:gamma', 'success'],
      ['ship', 'success'],
    ]);
  });
});
