/**
 * Load and parse optional `.portal/pipeline.yml` (or .yaml / .json).
 */

import { parse as parseYaml } from 'yaml';
import { invoke } from '@tauri-apps/api/core';
import { logger } from '$lib/domains/shared/services/logger';
import type { PipelineProblem, PortalPipelineFile } from './types';
import { fetchPipelineProblems } from './workflowPlan';

const log = logger.createScoped('PipelineFile');

const PIPELINE_RELATIVE_PATHS = [
  '.portal/pipeline.yml',
  '.portal/pipeline.yaml',
  '.portal/pipeline.json',
];

/** `strict` (doctor verify only) also rejects workflow steps naming unknown actions. */
export function parsePortalPipelineFile(raw: string, strict = false): PortalPipelineFile {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Empty pipeline file');
  }

  let data: unknown;
  if (trimmed.startsWith('{')) {
    data = JSON.parse(trimmed);
  } else {
    data = parseYaml(trimmed);
  }

  return validatePortalPipelineFile(data, strict);
}

// ponytail: known-action set for workflow refs is the file's own actions plus the
// built-in default ids (defaults.ts never has a profile here). A file workflow that
// references a *custom* DB action is the only false-reject; mergeCatalog still warns.
const RESERVED_ACTION_IDS = ['install', 'build', 'test', 'dev', 'lint', 'typecheck'];

/** A list or map where Rust reads text; any scalar (`as: 4`) it takes as its text. */
function isNested(value: unknown): boolean {
  return value !== null && typeof value === 'object';
}

/**
 * Throws on a `foreach` of a shape Rust cannot read, which fails the whole file there,
 * and when `strict` also on what else its `parse` rejects (no items at all, a repeated
 * item). Those also block the file; unless `strict`, the run says so with the backend's
 * message. A bad `as` name is `pipeline_check`'s to report, not a shape.
 */
function validateForeach(
  workflow: string,
  action: string,
  foreach: unknown,
  strict: boolean
): void {
  const where = `Workflow "${workflow}": foreach on '${action}'`;
  if (!foreach || typeof foreach !== 'object' || Array.isArray(foreach)) {
    throw new Error(`${where} must be an object with \`items\` or an \`items_file\``);
  }
  const { items, items_file: itemsFile, as: asVar } = foreach as Record<string, unknown>;
  if (isNested(itemsFile)) {
    throw new Error(`${where}: \`items_file\` must be a path string`);
  }
  if (isNested(asVar)) {
    throw new Error(`${where}: \`as\` must be a variable name`);
  }
  // YAML reads `[1, 2]` as numbers; the Rust parser takes them as the text "1", "2".
  if (items != null && (!Array.isArray(items) || items.some(isNested))) {
    throw new Error(`${where}: \`items\` must be a list of strings`);
  }
  if (!strict) return;

  const list: unknown[] = Array.isArray(items) ? items : [];
  if (list.length === 0 && itemsFile == null) {
    throw new Error(`${where} needs a non-empty \`items\` or an \`items_file\``);
  }
  // Only strings can be compared: `1.0` and `1` are one number here, two items in Rust.
  const texts = list.filter((i): i is string => typeof i === 'string');
  const dup = texts.find((t, i) => texts.indexOf(t) !== i);
  if (dup !== undefined) throw new Error(`${where} repeats item '${dup}'`);
}

export function validatePortalPipelineFile(data: unknown, strict = false): PortalPipelineFile {
  if (!data || typeof data !== 'object') {
    throw new Error('Pipeline file must be an object');
  }
  const obj = data as Record<string, unknown>;
  const version = obj.version;
  if (version !== 1 && version !== '1') {
    throw new Error(`Unsupported pipeline file version: ${String(version)}`);
  }

  const actions = (obj.actions ?? undefined) as PortalPipelineFile['actions'];
  if (actions != null) {
    if (typeof actions !== 'object' || Array.isArray(actions)) {
      throw new Error('`actions` must be a map of action id → definition');
    }
    for (const [id, def] of Object.entries(actions)) {
      if (!def || typeof def !== 'object' || typeof def.run !== 'string' || !def.run.trim()) {
        throw new Error(`Action "${id}" must have a non-empty \`run\` command`);
      }
    }
  }

  const workflows = (obj.workflows ?? undefined) as PortalPipelineFile['workflows'];
  const skipped = new Map<string, NonNullable<PortalPipelineFile['workflows']>[string]>();
  const warnings: string[] = [];
  if (workflows != null) {
    if (typeof workflows !== 'object' || Array.isArray(workflows)) {
      throw new Error('`workflows` must be a map of workflow id → definition');
    }
    const known = new Set([...RESERVED_ACTION_IDS, ...Object.keys(actions ?? {})]);
    for (const [id, def] of Object.entries(workflows)) {
      if (!def || !Array.isArray(def.steps) || def.steps.length === 0) {
        throw new Error(`Workflow "${id}" must have a non-empty \`steps\` array`);
      }
      for (const step of def.steps) {
        if (!step || typeof step.action !== 'string' || !step.action.trim()) {
          throw new Error(`Workflow "${id}" has a step with no \`action\``);
        }
        if (strict && !known.has(step.action)) {
          throw new Error(`Workflow "${id}" references unknown action "${step.action}"`);
        }
        if (step.foreach == null) continue;
        try {
          validateForeach(id, step.action, step.foreach, strict);
        } catch (e) {
          if (strict) throw e;
          // One warning per workflow: the UI keys the list by its text.
          if (!skipped.has(id)) {
            // The backend cannot read the file at all, so this is not the only loss.
            warnings.push(
              `${(e as Error).message}. The workflow is left out, and until it is fixed releases and the file's other foreach workflows cannot run either.`
            );
          }
          skipped.set(id, def);
        }
      }
    }
  }

  return {
    version: 1,
    release: (obj.release as PortalPipelineFile['release']) ?? undefined,
    actions: actions ?? undefined,
    workflows:
      skipped.size > 0
        ? Object.fromEntries(Object.entries(workflows!).filter(([id]) => !skipped.has(id)))
        : (workflows ?? undefined),
    ...(skipped.size > 0 && { warnings, skippedWorkflows: Object.fromEntries(skipped) }),
  };
}

/**
 * Asks the backend which workflows of a fanning-out file it would refuse
 * (`pipeline_check`). Each is left out like a malformed `foreach`, with a warning, or
 * thrown when `strict`. When the backend cannot say, the file is kept as it is.
 */
async function checkWorkflows(
  file: PortalPipelineFile,
  raw: string,
  strict: boolean
): Promise<PortalPipelineFile> {
  const fansOut = Object.values(file.workflows ?? {}).some((w) => w.steps.some((s) => s.foreach));
  if (!fansOut) return file;

  let problems: PipelineProblem[];
  try {
    problems = await fetchPipelineProblems(raw);
  } catch (e) {
    log.warn('Could not check the pipeline file', { error: String(e) });
    return file;
  }
  if (problems.length === 0) return file;

  const workflows = { ...file.workflows };
  const skippedWorkflows = { ...file.skippedWorkflows };
  const warnings = [...(file.warnings ?? [])];
  for (const { workflow, message } of problems) {
    const problem = `Workflow "${workflow}": ${message}`;
    if (strict) throw new Error(problem);
    const def = workflows[workflow];
    if (!def) continue;
    delete workflows[workflow];
    skippedWorkflows[workflow] = def;
    warnings.push(`${problem}. Only this workflow is left out until the file is fixed.`);
  }
  return { ...file, workflows, skippedWorkflows, warnings };
}

/**
 * Try to read `.portal/pipeline.yml` from a project path. A workflow with a malformed
 * `foreach`, or one the backend would refuse, is left out and named in `file.warnings`;
 * the rest of the file loads.
 * Returns null if there is no file, and also when it fails any other validation.
 */
export async function loadPortalPipelineFile(
  projectPath: string
): Promise<{ path: string; file: PortalPipelineFile } | null> {
  for (const relative of PIPELINE_RELATIVE_PATHS) {
    try {
      const content = await invoke<string>('coder_read_file', {
        workspaceRoot: projectPath,
        path: relative,
      });
      if (!content?.trim()) continue;
      const file = await checkWorkflows(parsePortalPipelineFile(content), content, false);
      for (const warning of file.warnings ?? []) log.warn(warning, { projectPath, relative });
      return { path: relative, file };
    } catch {
      // Missing file or outside workspace — try next candidate
    }
  }
  return null;
}

/**
 * Reload + validate for the Pipeline-Doctor verify step. Unlike
 * `loadPortalPipelineFile`, a present-but-invalid file throws (parse/validation
 * error) instead of being silently treated as missing — so a bad agent edit is
 * surfaced rather than falling back to the wrong default and re-failing.
 */
export async function reloadAndValidatePortalPipelineFile(
  projectPath: string
): Promise<{ path: string; file: PortalPipelineFile } | null> {
  for (const relative of PIPELINE_RELATIVE_PATHS) {
    let content: string;
    try {
      content = await invoke<string>('coder_read_file', {
        workspaceRoot: projectPath,
        path: relative,
      });
    } catch {
      continue; // candidate missing / outside workspace — not an error
    }
    if (!content?.trim()) continue;
    // invalid → throws
    const file = await checkWorkflows(parsePortalPipelineFile(content, true), content, true);
    return { path: relative, file };
  }
  return null;
}
