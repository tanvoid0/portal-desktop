import { generateId } from '$lib/domains/shared/utils';
/**
 * Unified Actions run API — single / list / workflow across local, GitHub, n8n.
 */

import { logger } from '$lib/domains/shared';
import type { Project } from '$lib/domains/projects/types';
import {
  scriptExecutionService,
  type ScriptExecutionInfo,
  type WorkflowPlanStep,
} from '$lib/domains/scripts/services/scriptExecutionService';
import {
  resolveDirectoryCatalog,
  resolveProjectCatalog,
  type ActionCatalog,
  type ResolveCatalogOptions,
} from './resolver';
import { profileFromDirectory, profileFromProject, profileVariables } from './profile';
import { toFailure } from './failure';
import { stepRecordPayload } from './stepRecord';
import { fetchWorkflowPlan } from './workflowPlan';
import { queryClient } from '$lib/domains/shared/query';
import { queryKeys } from '$lib/domains/shared/query/keys';
import { createAutomationContext } from '$lib/domains/automation/utils/automationContext';
import { listGitHubActions } from './adapters/githubAdapter';
import { listN8nActions, runN8nAction } from './adapters/n8nAdapter';
import { runGitHubWorkflow } from './adapters/githubAdapter';
import type {
  ActionPlanPreview,
  ActionRunOptions,
  ActionRunResult,
  ActionStepResult,
  UnifiedAction,
  UnifiedWorkflow,
  WorkflowPlanNode,
} from './types';

const log = logger.createScoped('ActionsService');

function summarizeExecutionFailure(exec: ScriptExecutionInfo): string {
  if (exec.error?.trim()) return exec.error.trim();

  const tail = (exec.output || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-6)
    .join('\n');

  if (tail) {
    return exec.exitCode != null ? `Exit code ${exec.exitCode}\n${tail}` : tail;
  }

  if (exec.status === 'cancelled') return 'Execution was cancelled';
  if (exec.exitCode != null) return `Exit code ${exec.exitCode}`;
  return `Execution ${exec.status}`;
}

export interface ProjectActionsHandle {
  list: () => Promise<UnifiedAction[]>;
  workflows: () => Promise<UnifiedWorkflow[]>;
  catalog: () => Promise<ActionCatalog>;
  run: (target: string | string[], options?: ActionRunOptions) => Promise<ActionRunResult>;
  /** Run these already-resolved actions as-is — no catalog re-resolve, so what the
   *  caller checked is exactly what executes (doctor Verify, QA-153). */
  runResolved: (actions: UnifiedAction[], options?: ActionRunOptions) => Promise<ActionRunResult>;
  preview: (target: string | string[], options?: ActionRunOptions) => Promise<ActionPlanPreview>;
}

function topoSortSteps(steps: UnifiedWorkflow['steps'], only?: string[]): string[] {
  const filtered = only?.length ? steps.filter((s) => only.includes(s.action)) : steps;
  const ids = new Set(filtered.map((s) => s.action));
  const needs = new Map(filtered.map((s) => [s.action, (s.needs ?? []).filter((n) => ids.has(n))]));
  const result: string[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  function visit(id: string) {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Circular dependency in workflow involving "${id}"`);
    }
    visiting.add(id);
    for (const dep of needs.get(id) ?? []) visit(dep);
    visiting.delete(id);
    visited.add(id);
    result.push(id);
  }

  for (const id of ids) visit(id);
  return result;
}

/**
 * A workflow with `foreach` steps, expanded by the backend (`workflow_plan`, the same
 * expansion a release run uses) into one node per item. The result is a plain
 * workflow + catalog whose ids are the node ids, so ordering, the step tree and the
 * run all work on it unchanged. Never falls back to running the step once: without a
 * project to plan against, or when planning fails (e.g. a missing `items_file`), the
 * error comes back for the caller to refuse the run.
 */
async function expandFanOut(
  workflow: UnifiedWorkflow,
  catalog: ActionCatalog,
  options: { project?: Project; only?: string[] }
): Promise<{ workflow: UnifiedWorkflow; catalog: ActionCatalog } | { error: string }> {
  const { project } = options;
  const projectId = project ? parseInt(project.id, 10) : NaN;
  if (!project || Number.isNaN(projectId)) {
    return {
      error: `Workflow "${workflow.id}" repeats a step over items (foreach), which runs only from a project`,
    };
  }
  let nodes: WorkflowPlanNode[];
  try {
    nodes = (await fetchWorkflowPlan(projectId, workflow.id)).steps;
  } catch (e) {
    return {
      error: `Cannot expand workflow "${workflow.id}": ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  const only = options.only;
  const selected = only?.length ? nodes.filter((n) => only.includes(n.action)) : nodes;

  // The item is also a `${VAR}` value; it must not silently replace a built-in one.
  const builtIns = Object.keys(profileVariables(profileFromProject(project)));
  const clash = selected.find((n) => n.item && builtIns.includes(n.item.var))?.item;
  if (clash) {
    return {
      error: `Workflow "${workflow.id}": foreach \`as: ${clash.var}\` collides with the built-in variable ${clash.var}`,
    };
  }

  // An external node is a catalog action the file does not define (a default or
  // custom one): it stays the catalog's entry, so it runs exactly as in a plain workflow.
  const derived: UnifiedAction[] = selected
    .filter((n) => !n.external)
    .map((n) => ({
      id: n.id,
      name: n.name,
      source: 'file',
      runner: 'local',
      command: n.command,
      longRunning: n.longRunning,
      env: n.env,
      cwd: n.cwd ?? undefined,
      item: n.item ?? undefined,
    }));
  const ids = new Set(derived.map((a) => a.id));
  return {
    workflow: {
      ...workflow,
      steps: selected.map((n) => ({ action: n.id, needs: n.dependsOn })),
    },
    catalog: {
      ...catalog,
      actions: [...catalog.actions.filter((a) => !ids.has(a.id)), ...derived],
    },
  };
}

/** Plan for the step tree: topo-ordered, needs limited to steps that are in the run. */
function buildWorkflowPlan(
  workflow: UnifiedWorkflow,
  actionIds: string[],
  catalog: ActionCatalog
): WorkflowPlanStep[] {
  return actionIds.map((id) => ({
    id,
    name: catalog.actions.find((a) => a.id === id)?.name ?? id,
    needs: (workflow.steps.find((s) => s.action === id)?.needs ?? []).filter((n) =>
      actionIds.includes(n)
    ),
  }));
}

class ActionsService {
  private static instance: ActionsService;

  static getInstance(): ActionsService {
    if (!ActionsService.instance) {
      ActionsService.instance = new ActionsService();
    }
    return ActionsService.instance;
  }

  async catalogForProject(
    project: Project,
    options?: ResolveCatalogOptions
  ): Promise<ActionCatalog> {
    const local = await resolveProjectCatalog(project, options);
    const [github, n8n] = await Promise.all([
      listGitHubActions(project).catch((err) => {
        log.warn('GitHub actions catalog failed', { err });
        return {
          actions: [] as UnifiedAction[],
          workflows: [] as UnifiedWorkflow[],
          warnings: [] as string[],
        };
      }),
      listN8nActions(project).catch((err) => {
        log.warn('n8n actions catalog failed', { err });
        return {
          actions: [] as UnifiedAction[],
          workflows: [] as UnifiedWorkflow[],
          warnings: [] as string[],
        };
      }),
    ]);

    return {
      ...local,
      actions: [...local.actions, ...github.actions, ...n8n.actions],
      workflows: [...local.workflows, ...github.workflows, ...n8n.workflows],
      warnings: [...local.warnings, ...github.warnings, ...n8n.warnings],
    };
  }

  async catalogForDirectory(
    cwd: string,
    options?: ResolveCatalogOptions & { packageManager?: string }
  ): Promise<ActionCatalog> {
    return resolveDirectoryCatalog(cwd, options);
  }

  forProject(project: Project): ProjectActionsHandle {
    return {
      list: async () => (await this.catalogForProject(project)).actions,
      workflows: async () => (await this.catalogForProject(project)).workflows,
      catalog: () => this.catalogForProject(project),
      run: (target, options) => this.run(target, { ...options, project }),
      runResolved: (list, options) =>
        this.runActionList(list, {
          ...options,
          project,
          cwd: project.path,
          target: list.map((a) => a.id),
        }),
      preview: (target, options) => this.preview(target, { ...options, project }),
    };
  }

  async preview(
    target: string | string[],
    options: ActionRunOptions & { project?: Project; cwd?: string } = {}
  ): Promise<ActionPlanPreview> {
    const plan = await this.resolveLocalPlan(target, options);
    return {
      ready: plan.errors.length === 0 && plan.steps.length > 0,
      steps: plan.steps,
      errors: plan.errors,
      warnings: plan.warnings,
    };
  }

  async run(
    target: string | string[],
    options: ActionRunOptions & { project?: Project; cwd?: string } = {}
  ): Promise<ActionRunResult> {
    const cwd =
      options.cwd ?? options.project?.path ?? (typeof target === 'string' ? undefined : undefined);

    if (!cwd && !options.project) {
      throw new Error('cwd or project required to run actions');
    }

    const workingDir = cwd ?? options.project!.path;
    const catalog = options.project
      ? await this.catalogForProject(options.project)
      : await this.catalogForDirectory(workingDir);

    // Workflow or single action dispatch by runner
    if (typeof target === 'string') {
      const workflow = catalog.workflows.find((w) => w.id === target);
      if (workflow) {
        return this.runWorkflow(workflow, catalog, {
          ...options,
          cwd: workingDir,
        });
      }
      const action = catalog.actions.find((a) => a.id === target);
      if (!action) {
        throw new Error(`Unknown action or workflow: ${target}`);
      }
      return this.runActionList([action], {
        ...options,
        cwd: workingDir,
        target,
      });
    }

    const actions = target.map((id) => {
      const action = catalog.actions.find((a) => a.id === id);
      if (!action) throw new Error(`Unknown action: ${id}`);
      return action;
    });
    return this.runActionList(actions, {
      ...options,
      cwd: workingDir,
      target,
    });
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private async resolveLocalPlan(
    target: string | string[],
    options: ActionRunOptions & { project?: Project; cwd?: string }
  ) {
    const workingDir = options.cwd ?? options.project?.path;
    if (!workingDir) {
      return {
        steps: [],
        errors: ['cwd or project required'],
        warnings: [] as string[],
      };
    }

    let catalog = options.project
      ? await this.catalogForProject(options.project)
      : await this.catalogForDirectory(workingDir);

    let actionIds: string[];
    let wf: UnifiedWorkflow | undefined;
    if (typeof target === 'string') {
      let workflow = catalog.workflows.find((w) => w.id === target);
      if (workflow) {
        if (workflow.runner !== 'local') {
          return {
            steps: [],
            errors: [
              `Preview of remote workflow "${target}" (${workflow.runner}) is not available locally`,
            ],
            warnings: catalog.warnings,
          };
        }
        let only = options.only;
        if (workflow.steps.some((s) => s.foreach)) {
          const expanded = await expandFanOut(workflow, catalog, options);
          if ('error' in expanded) {
            return { steps: [], errors: [expanded.error], warnings: catalog.warnings };
          }
          ({ workflow, catalog } = expanded);
          only = undefined;
        }
        wf = workflow;
        try {
          actionIds = topoSortSteps(workflow.steps, only);
        } catch (e) {
          return {
            steps: [],
            errors: [e instanceof Error ? e.message : String(e)],
            warnings: catalog.warnings,
          };
        }
      } else {
        actionIds = [target];
      }
    } else {
      actionIds = target;
    }

    const errors: string[] = [];
    const steps: ActionPlanPreview['steps'] = [];
    for (const id of actionIds) {
      const action = catalog.actions.find((a) => a.id === id);
      if (!action) {
        errors.push(`Unknown action: ${id}`);
        continue;
      }
      if (action.runner !== 'local' || !action.command) {
        errors.push(`Action "${id}" is not a local runnable command`);
        continue;
      }
      steps.push({
        id: action.id,
        name: action.name,
        command: action.command,
        longRunning: action.longRunning,
        dependsOn: (wf?.steps.find((s) => s.action === id)?.needs ?? []).filter((n) =>
          actionIds.includes(n)
        ),
        ...(action.item && { item: action.item }),
      });
    }

    return { steps, errors, warnings: catalog.warnings };
  }

  private async runWorkflow(
    workflow: UnifiedWorkflow,
    catalog: ActionCatalog,
    options: ActionRunOptions & { cwd: string; project?: Project }
  ): Promise<ActionRunResult> {
    if (workflow.runner === 'github') {
      const result = await runGitHubWorkflow(workflow, options.project);
      return {
        success: result.success,
        cwd: options.cwd,
        target: workflow.id,
        steps: [
          {
            name: workflow.name,
            actionId: workflow.id,
            status: result.success ? 'success' : 'failed',
            error: result.error,
            runner: 'github',
          },
        ],
        remoteRunId: result.remoteRunId,
      };
    }

    if (workflow.runner === 'n8n') {
      const result = await runN8nAction(workflow.id, options.project);
      return {
        success: result.success,
        cwd: options.cwd,
        target: workflow.id,
        steps: [
          {
            name: workflow.name,
            actionId: workflow.id,
            status: result.success ? 'success' : 'failed',
            error: result.error,
            runner: 'n8n',
          },
        ],
        remoteRunId: result.remoteRunId,
      };
    }

    const refuse = (error: string): ActionRunResult => ({
      success: false,
      cwd: options.cwd,
      target: workflow.id,
      steps: [
        {
          name: workflow.name,
          actionId: workflow.id,
          status: 'failed',
          error,
          runner: 'local',
        },
      ],
    });

    let only = options.only;
    if (workflow.steps.some((s) => s.foreach)) {
      const expanded = await expandFanOut(workflow, catalog, options);
      if ('error' in expanded) return refuse(expanded.error);
      ({ workflow, catalog } = expanded);
      only = undefined;
    }

    let actionIds: string[];
    try {
      actionIds = topoSortSteps(workflow.steps, only);
    } catch (e) {
      return refuse(e instanceof Error ? e.message : String(e));
    }

    const actions = actionIds.map((id) => {
      const action = catalog.actions.find((a) => a.id === id);
      if (!action) throw new Error(`Unknown action: ${id}`);
      return action;
    });

    return this.runActionList(actions, {
      ...options,
      target: workflow.id,
      run: {
        workflowRunId: generateId(),
        workflowId: workflow.id,
        workflowPlan: buildWorkflowPlan(workflow, actionIds, catalog),
      },
    });
  }

  private async runActionList(
    actions: UnifiedAction[],
    options: ActionRunOptions & {
      cwd: string;
      project?: Project;
      target: string | string[];
      /** Set for workflow runs only; single-action runs stay without a run id. */
      run?: { workflowRunId: string; workflowId: string; workflowPlan: WorkflowPlanStep[] };
    }
  ): Promise<ActionRunResult> {
    const stopOnError = options.stopOnError ?? true;
    const results: ActionStepResult[] = [];
    let success = true;

    // Values for the `${PROJECT_PATH}`-style placeholders in action commands.
    // Sent as parameters, never spliced here: the backend quotes them for the shell.
    const profile = options.project
      ? profileFromProject(options.project as Project)
      : profileFromDirectory(options.cwd);
    const parameters = profileVariables(profile);

    // Sync automation context builtins for any downstream that still needs them
    if (options.project) {
      createAutomationContext({
        cwd: options.cwd,
        variables: { ...parameters, ...options.variables },
        secrets: options.secrets,
        profile,
      });
    }

    // A workflow step that spawns no process leaves no script_executions row, so the
    // reopened run tree would show it pending/skipped: write the finished row ourselves.
    const record = async (step: ActionStepResult) => {
      const run = options.run;
      if (!run) return;
      try {
        await scriptExecutionService.recordInteractive({
          workingDirectory: options.cwd,
          ...stepRecordPayload(run, step),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.actions.workflowRun(run.workflowRunId),
        });
      } catch (e) {
        log.warn('Failed to record step row', { step: step.actionId, error: e });
      }
    };

    for (const action of actions) {
      if (!success && stopOnError) {
        results.push({
          name: action.name,
          actionId: action.id,
          command: action.command,
          status: 'skipped',
          runner: action.runner,
        });
        continue;
      }

      if (action.runner === 'github') {
        const remote = await runGitHubWorkflow(
          {
            id: action.id,
            name: action.name,
            source: 'github',
            runner: 'github',
            steps: [],
            remoteId: action.workflowId,
          },
          options.project
        );
        results.push({
          name: action.name,
          actionId: action.id,
          status: remote.success ? 'success' : 'failed',
          error: remote.error,
          runner: 'github',
        });
        await record(results[results.length - 1]);
        if (!remote.success) {
          success = false;
          if (stopOnError) break;
        }
        continue;
      }

      if (action.runner === 'n8n') {
        const remote = await runN8nAction(action.webhookId ?? action.id, options.project);
        results.push({
          name: action.name,
          actionId: action.id,
          status: remote.success ? 'success' : 'failed',
          error: remote.error,
          runner: 'n8n',
        });
        await record(results[results.length - 1]);
        if (!remote.success) {
          success = false;
          if (stopOnError) break;
        }
        continue;
      }

      if (!action.command) {
        results.push({
          name: action.name,
          actionId: action.id,
          status: 'failed',
          error: 'Local action has no command',
          runner: 'local',
        });
        await record(results[results.length - 1]);
        success = false;
        if (stopOnError) break;
        continue;
      }

      let spawned = false;
      try {
        // Ad-hoc Actions catalog entries are not `blocks` rows — omit blockId
        // so script_executions FK is satisfied (null is allowed for freestyle runs).
        const executionId = await scriptExecutionService.executeScript({
          command: action.command,
          // A fanned-out node's item is both an env var and a `${VAR}` placeholder value.
          parameters: {
            ...parameters,
            ...(action.item && { [action.item.var]: action.item.value }),
          },
          workingDirectory: action.cwd ?? options.cwd,
          // Action runs are non-interactive: CI=true keeps package managers and
          // test runners from prompting / dropping into watch mode (QA-129).
          env: { CI: 'true', ...action.env },
          ...(options.run && { ...options.run, stepId: action.id }),
        });
        // Surface the run as "running" the instant the process spawns (QA-130),
        // instead of only after it finishes.
        spawned = true;
        options.onStepStart?.({
          actionId: action.id,
          executionId,
          workflowRunId: options.run?.workflowRunId,
        });
        const finished = await this.waitForExecution(executionId, action.longRunning);
        const stepSuccess = finished.status === 'success';
        const stopped = finished.status === 'cancelled';
        results.push({
          name: action.name,
          actionId: action.id,
          command: action.command,
          status: stepSuccess ? 'success' : stopped ? 'cancelled' : 'failed',
          executionId,
          exitCode: finished.exitCode,
          output: finished.output,
          error: stepSuccess || stopped ? undefined : summarizeExecutionFailure(finished),
          runner: 'local',
        });
        // A Stop ends the whole run, whatever stopOnError says.
        if (stopped) {
          success = false;
          break;
        }
        if (!stepSuccess) {
          success = false;
          if (stopOnError) break;
        }
      } catch (error) {
        success = false;
        results.push({
          name: action.name,
          actionId: action.id,
          command: action.command,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
          runner: 'local',
        });
        if (!spawned) await record(results[results.length - 1]);
        if (stopOnError) break;
      }
    }

    const result: ActionRunResult = {
      success,
      cwd: options.cwd,
      target: options.target,
      steps: results,
    };
    result.failure = toFailure(result) ?? undefined;
    return result;
  }

  private async waitForExecution(
    executionId: string,
    longRunning = false
  ): Promise<ScriptExecutionInfo> {
    const pollMs = 500;
    const maxWait = longRunning ? undefined : 30 * 60 * 1000;
    const start = Date.now();

    for (;;) {
      const exec = await scriptExecutionService.getExecution(executionId);
      if (!exec) throw new Error(`Execution not found: ${executionId}`);

      if (['success', 'failed', 'cancelled'].includes(exec.status)) {
        return exec;
      }

      if (maxWait !== undefined && Date.now() - start > maxWait) {
        throw new Error(`Execution timed out: ${executionId}`);
      }

      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
}

export const actionsService = ActionsService.getInstance();

/** Primary public API */
export const actions = {
  run: (
    target: string | string[],
    options?: ActionRunOptions & { project?: Project; cwd?: string }
  ) => actionsService.run(target, options),

  preview: (
    target: string | string[],
    options?: ActionRunOptions & { project?: Project; cwd?: string }
  ) => actionsService.preview(target, options),

  forProject: (project: Project) => actionsService.forProject(project),

  forDirectory: (cwd: string, packageManager?: string) => ({
    list: async () => (await actionsService.catalogForDirectory(cwd, { packageManager })).actions,
    workflows: async () =>
      (await actionsService.catalogForDirectory(cwd, { packageManager })).workflows,
    catalog: () => actionsService.catalogForDirectory(cwd, { packageManager }),
    run: (target: string | string[], options?: ActionRunOptions) =>
      actionsService.run(target, { ...options, cwd }),
    preview: (target: string | string[], options?: ActionRunOptions) =>
      actionsService.preview(target, { ...options, cwd }),
  }),

  catalogForProject: (project: Project, options?: ResolveCatalogOptions) =>
    actionsService.catalogForProject(project, options),
};
