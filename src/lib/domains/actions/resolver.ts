/**
 * ActionResolver — merge metadata defaults → custom DB → `.portal/pipeline.yml`.
 * Highest priority wins for the same action/workflow id.
 */

import { invoke } from '$lib/backend';
import type { Project } from '$lib/domains/projects/types';
import { logger } from '$lib/domains/shared/services/logger';
import { buildDefaultActions, buildDefaultWorkflows } from './defaults';
import { loadPortalPipelineFile, parsePortalPipelineFile } from './pipelineFile';
import { profileFromDirectory, profileFromProject } from './profile';
import { isInsideProject, resolvePath } from './projectScope';
import { tsconfigNamesFiles } from './tsconfig';
import type {
  PortalPipelineFile,
  ProjectAutomationProfile,
  ReleaseSpec,
  UnifiedAction,
  UnifiedWorkflow,
} from './types';

const log = logger.createScoped('ActionResolver');

export interface ResolveCatalogOptions {
  /** Custom actions from Portal UI / DB (mid priority) */
  customActions?: UnifiedAction[];
  customWorkflows?: UnifiedWorkflow[];
  /** Pre-parsed file (skips disk read) — highest priority */
  file?: PortalPipelineFile | null;
  /** Skip reading `.portal/pipeline.yml` from disk */
  skipFileLoad?: boolean;
  /** Include lint only when true (caller may detect script) */
  includeLint?: boolean;
}

export interface ActionCatalog {
  profile: ProjectAutomationProfile;
  actions: UnifiedAction[];
  workflows: UnifiedWorkflow[];
  /** File workflows that could not load: not runnable, but the release guard reads them. */
  skippedWorkflows?: UnifiedWorkflow[];
  /** The file's `release:` block. */
  release?: ReleaseSpec;
  filePath?: string;
  warnings: string[];
}

function mergeById<T extends { id: string }>(layers: T[][]): T[] {
  const map = new Map<string, T>();
  for (const layer of layers) {
    for (const item of layer) {
      map.set(item.id, item);
    }
  }
  return [...map.values()];
}

/** A YAML scalar as the text the backend reads it as (`3000` is "3000"); null for a list or map. */
function scalarText(value: unknown): string | null {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : null;
}

/**
 * `rel` under the project `root`, as the Rust runner's `Path::join` makes it (an absolute
 * `rel` stands alone), with `.` and `..` resolved so the folder a run is filed under is
 * the one it executes in. Written with the root's separators.
 */
function joinProjectPath(root: string, rel: string): string {
  const absolute = /^([A-Za-z]:|[\\/])/.test(rel);
  const resolved = resolvePath(absolute ? rel : `${root}/${rel}`);
  return root.includes('\\') ? resolved.replace(/\//g, '\\') : resolved;
}

/** `run:` keeps its `${VAR}` placeholders: the backend fills them at run time,
 *  quoted for the shell, so a value can never become shell syntax. `env` keeps its too
 *  (filled in raw when the run starts). `cwd` is relative to the project root in the file
 *  and absolute on the action, which is what a run is started in (QA-327). */
function fileActionsToUnified(
  file: PortalPipelineFile,
  root: string,
  warnings: string[]
): UnifiedAction[] {
  if (!file.actions) return [];
  return Object.entries(file.actions).map(([id, def]) => {
    const declared = scalarText(def.cwd)?.trim();
    const cwd = declared ? joinProjectPath(root, declared) : undefined;
    // The release runner lets a cwd leave the project, so this does too: but the run is then
    // filed under another project or none, so say so where the catalog's warnings show.
    if (cwd && !isInsideProject(cwd, root)) {
      const warning = `Action "${id}": cwd ${declared} is outside the project (${cwd}), so its runs are not listed under this project`;
      warnings.push(warning);
      log.warn(warning, { root });
    }
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(def.env ?? {})) {
      const text = scalarText(value);
      if (text === null) {
        warnings.push(`Action "${id}": env ${name} must be text, so it is left out`);
      } else {
        env[name] = text;
      }
    }
    return {
      id,
      name: def.name ?? id,
      description: def.description,
      source: 'file' as const,
      runner: 'local' as const,
      category: def.category,
      command: def.run,
      longRunning: def.longRunning,
      ...(cwd && { cwd }),
      ...(Object.keys(env).length > 0 && { env }),
    };
  });
}

function fileWorkflowsToUnified(workflows: PortalPipelineFile['workflows']): UnifiedWorkflow[] {
  if (!workflows) return [];
  return Object.entries(workflows).map(([id, def]) => ({
    id,
    name: def.name ?? id,
    description: def.description,
    source: 'file' as const,
    runner: 'local' as const,
    steps: def.steps.map((s) => ({
      action: s.action,
      needs: s.needs,
      foreach: s.foreach ?? undefined,
    })),
  }));
}

export function mergeCatalog(
  profile: ProjectAutomationProfile,
  options: ResolveCatalogOptions = {}
): ActionCatalog {
  const warnings: string[] = [...(options.file?.warnings ?? [])];
  let defaults = buildDefaultActions(profile);
  if (options.includeLint === false) {
    defaults = defaults.filter((a) => a.id !== 'lint');
  }
  const defaultWorkflows = buildDefaultWorkflows(defaults);

  const customActions = options.customActions ?? [];
  const customWorkflows = options.customWorkflows ?? [];

  const file = options.file ?? null;
  const fromFileActions = file ? fileActionsToUnified(file, profile.path, warnings) : [];
  const fromFileWorkflows = fileWorkflowsToUnified(file?.workflows);
  const skippedWorkflows = fileWorkflowsToUnified(file?.skippedWorkflows);

  // Priority (last wins): defaults → custom → file
  const actions = mergeById([defaults, customActions, fromFileActions]);
  // A skipped file workflow must not be replaced by a default or custom one of its id:
  // running that instead of what the file says would be a silent substitution.
  const workflows = mergeById([defaultWorkflows, customWorkflows, fromFileWorkflows]).filter(
    (w) => !skippedWorkflows.some((s) => s.id === w.id)
  );

  // Validate workflow steps reference known actions
  for (const wf of workflows) {
    for (const step of wf.steps) {
      if (!actions.find((a) => a.id === step.action)) {
        warnings.push(`Workflow "${wf.id}" references unknown action "${step.action}"`);
      }
    }
  }

  return { profile, actions, workflows, skippedWorkflows, release: file?.release, warnings };
}

/**
 * Read package.json `scripts` from the project root, and whether bare `tsc --noEmit` there is a
 * real check (`tscChecksRoot`: `typescript` is listed and the root tsconfig.json names files).
 * scripts null = file confirmed missing; undefined = could not tell (BOM-safe parse, bad JSON,
 * IPC error) -> defaults fall back to "assume scripts exist".
 */
async function probeRoot(
  root: string
): Promise<Pick<ProjectAutomationProfile, 'scripts' | 'tscChecksRoot'>> {
  let raw: string;
  try {
    raw = await invoke<string>('coder_read_file', {
      workspaceRoot: root,
      path: 'package.json',
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      scripts: /os error [23]\b|no such file|cannot find the (file|path)|not found/i.test(msg)
        ? null
        : undefined,
      tscChecksRoot: false,
    };
  }
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const hasTypescript = 'typescript' in { ...parsed.dependencies, ...parsed.devDependencies };
    return {
      scripts: parsed.scripts ?? {},
      tscChecksRoot: hasTypescript && (await rootTsconfigNamesFiles(root)),
    };
  } catch {
    return { scripts: undefined, tscChecksRoot: false };
  }
}

async function rootTsconfigNamesFiles(root: string): Promise<boolean> {
  try {
    return tsconfigNamesFiles(
      await invoke<string>('coder_read_file', { workspaceRoot: root, path: 'tsconfig.json' })
    );
  } catch {
    // No root tsconfig (or none readable): no bare `tsc` row.
    return false;
  }
}

/** Resolve catalog for a registered project (loads `.portal/pipeline.yml` when present). */
export async function resolveProjectCatalog(
  project: Project,
  options: ResolveCatalogOptions = {}
): Promise<ActionCatalog> {
  await import('$lib/domains/projects/utils/iconRegistry').then((m) =>
    m.projectIconRegistry.ensureNames(project)
  );

  const profile = profileFromProject(project);
  Object.assign(profile, await probeRoot(project.path));
  let file = options.file ?? null;
  let filePath: string | undefined;

  if (!options.skipFileLoad && file == null) {
    const loaded = await loadPortalPipelineFile(project.path);
    if (loaded) {
      file = loaded.file;
      filePath = loaded.path;
    }
  }

  const catalog = mergeCatalog(profile, { ...options, file });
  return { ...catalog, filePath };
}

/** Resolve catalog for an arbitrary directory (local defaults + optional file). */
export async function resolveDirectoryCatalog(
  cwd: string,
  options: ResolveCatalogOptions & { packageManager?: string } = {}
): Promise<ActionCatalog> {
  const profile = profileFromDirectory(cwd, options.packageManager ?? 'npm');
  Object.assign(profile, await probeRoot(cwd));
  let file = options.file ?? null;
  let filePath: string | undefined;

  if (!options.skipFileLoad && file == null) {
    const loaded = await loadPortalPipelineFile(cwd);
    if (loaded) {
      file = loaded.file;
      filePath = loaded.path;
    }
  }

  const catalog = mergeCatalog(profile, { ...options, file });
  return { ...catalog, filePath };
}

/** Sync helper for tests — merge with optional YAML/JSON string */
export function resolveCatalogFromFileContent(
  profile: ProjectAutomationProfile,
  rawFile: string | null,
  options: ResolveCatalogOptions = {}
): ActionCatalog {
  const file = rawFile ? parsePortalPipelineFile(rawFile) : (options.file ?? null);
  return mergeCatalog(profile, { ...options, file, skipFileLoad: true });
}
