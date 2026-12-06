/**
 * `workflow_plan`: a `.portal/pipeline.yml` workflow with `foreach` fanned out by the
 * backend — the same expansion a release run uses, so the catalog never re-implements it.
 * `pipeline_check`: what the backend would refuse, so the rules live in Rust only.
 */

import { invokeClient } from '$lib/utils/invokeClient';
import type { PipelineProblem, WorkflowPlan, WorkflowPlanNode } from './types';

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {};
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeNode(raw: unknown): WorkflowPlanNode {
  const node = asRecord(raw);
  const id = asString(node.id);
  if (!id) throw new Error('Workflow plan has a step with no id');
  const item = asRecord(node.item);
  const dependsOn = node.dependsOn ?? node.depends_on;
  return {
    id,
    name: asString(node.name) || id,
    action: asString(node.action) || id,
    dependsOn: Array.isArray(dependsOn) ? dependsOn.map(String) : [],
    command: asString(node.command),
    cwd: asString(node.cwd) || null,
    env: Object.fromEntries(Object.entries(asRecord(node.env)).map(([k, v]) => [k, String(v)])),
    longRunning: Boolean(node.longRunning ?? node.long_running),
    item:
      typeof item.var === 'string' && typeof item.value === 'string'
        ? { var: item.var, value: item.value }
        : null,
    external: node.external === true,
  };
}

export function normalizeWorkflowPlan(raw: unknown): WorkflowPlan {
  const plan = asRecord(raw);
  if (!Array.isArray(plan.steps)) throw new Error('The workflow plan is unavailable');
  return { id: asString(plan.id), steps: plan.steps.map(normalizeNode) };
}

/** Throws when the backend cannot say: the file does not load there, or no backend. */
export async function fetchPipelineProblems(yaml: string): Promise<PipelineProblem[]> {
  const raw = await invokeClient.post<unknown>('pipeline_check', { yaml });
  if (!Array.isArray(raw)) throw new Error('The pipeline check is unavailable');
  return raw
    .map(asRecord)
    .map((p) => ({ workflow: asString(p.workflow), message: asString(p.message) }))
    .filter((p) => p.workflow && p.message);
}

/** Throws the backend's message when the workflow cannot be planned (e.g. a missing `items_file`). */
export async function fetchWorkflowPlan(
  projectId: number,
  workflowId: string
): Promise<WorkflowPlan> {
  return normalizeWorkflowPlan(
    await invokeClient.post<unknown>('workflow_plan', { projectId, workflowId })
  );
}
