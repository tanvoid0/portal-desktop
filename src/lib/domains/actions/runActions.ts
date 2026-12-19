/**
 * What you can do to one action run (a `script_executions` row) — shared by the
 * run detail and the runs list's right-click menu so both behave the same.
 */
import {
  scriptExecutionService,
  type ScriptExecutionInfo,
} from '$lib/domains/scripts/services/scriptExecutionService';
import { invoke } from '$lib/backend';
import { confirmAction } from '$lib/utils/confirm';
import { toast } from '$lib/utils/toast';
import { logger } from '$lib/domains/shared/services/logger';
import { loadPortalPipelineFile } from './pipelineFile';
import { resolveDirectoryCatalog } from './resolver';
import { runRequester, toTerminalText } from './runOutput';
import type { PortalPipelineFile } from './types';

const log = logger.createScoped('runActions');

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const isActive = (run: { status: string }) =>
  run.status === 'running' || run.status === 'pending' || run.status === 'queued';

/** Stop the run and its process tree. A run an MCP client asked for confirms
 *  first: that client reads the run back as stopped, not failed. */
export async function stopRun(
  exec: {
    id: string;
    triggeredBy: string;
    kind?: 'action' | 'pipeline' | 'release';
    /** The command or pipeline name, so the toast says which run stopped. */
    title?: string;
  },
  opts: { confirmed?: boolean } = {}
): Promise<boolean> {
  const by = runRequester(exec.triggeredBy);
  if (
    by &&
    !opts.confirmed &&
    !(await confirmAction(
      `${by} started this run. Stopping it reports the run to that client as stopped by you.`,
      'Stop run?',
      { confirmLabel: 'Stop', destructive: true }
    ))
  ) {
    return false;
  }
  try {
    if (exec.kind && exec.kind !== 'action') {
      await invoke('cancel_pipeline_execution', { executionId: exec.id });
    } else {
      await scriptExecutionService.cancelExecution(exec.id);
    }
    toast.info('Run stopped', exec.title);
    return true;
  } catch (err) {
    toast.error('Could not stop run', message(err));
    return false;
  }
}

/** The text of `template` (an action's `run:`) with each `${x}` / `$x` placeholder as a wildcard. */
function matchesRunTemplate(template: string, command: string): boolean {
  if (template === command) return true;
  const parts = template.split(/\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*/);
  if (parts.length < 2) return false;
  const escaped = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.*')}$`, 's').test(command);
}

/**
 * The env a Rerun gives the run: the names the run row kept, looked up again in the
 * `.portal/pipeline.yml` action it came from (the values are never stored). Throws, with
 * the reason, when the file, the action or a name is gone, so the Rerun does not start
 * a run that prints `undefined`.
 */
async function resolveRerunEnv(exec: ScriptExecutionInfo): Promise<Record<string, string>> {
  const names = exec.envNames ?? [];
  if (names.length === 0) return {};
  const cwd = exec.workingDirectory;
  if (!cwd) throw new Error('This run has no folder, so its pipeline.yml action cannot be found');
  // The run may have started in a subfolder of the project: look upward for the file.
  let root: string | null = null;
  let file: PortalPipelineFile | null = null;
  let dir = cwd.replace(/[\\/]+$/, '');
  for (let depth = 0; depth < 8 && dir; depth++) {
    const loaded = await loadPortalPipelineFile(dir);
    if (loaded) {
      root = dir;
      file = loaded.file;
      break;
    }
    const parent = dir.replace(/[\\/][^\\/]*$/, '');
    if (parent === dir || !/[\\/]/.test(dir)) break;
    dir = parent;
  }
  if (!root || !file) throw new Error(`No .portal/pipeline.yml found for ${cwd}`);
  const catalog = await resolveDirectoryCatalog(root, { file });
  const candidates = catalog.actions.filter(
    (a) => a.source === 'file' && a.command && matchesRunTemplate(a.command, exec.command)
  );
  const action =
    candidates.find((a) => names.every((n) => a.env && n in a.env)) ?? candidates[0] ?? null;
  if (!action) {
    throw new Error(`The action for "${exec.command}" is no longer in .portal/pipeline.yml`);
  }
  const missing = names.filter((n) => !(action.env && n in action.env));
  if (missing.length > 0) {
    throw new Error(
      `Action "${action.id}" in .portal/pipeline.yml no longer sets ${missing.join(', ')}`
    );
  }
  return Object.fromEntries(names.map((n) => [n, action.env?.[n] ?? '']));
}

/** Start the same command in the same folder, with the env the action declares now. Returns the new run's id. */
export async function rerun(exec: ScriptExecutionInfo): Promise<string | null> {
  try {
    const actionEnv = await resolveRerunEnv(exec);
    return await scriptExecutionService.executeScript({
      command: exec.command,
      workingDirectory: exec.workingDirectory ?? undefined,
      // Same as an Actions run: non-interactive (QA-129).
      env: { CI: 'true', ...actionEnv },
    });
  } catch (err) {
    log.error('Rerun failed', { id: exec.id, error: message(err) });
    toast.error('Could not start run', message(err));
    return null;
  }
}

export async function deleteRun(exec: { id: string }): Promise<boolean> {
  const ok = await confirmAction(
    'Delete this run and its output? This cannot be undone.',
    'Delete run?',
    { confirmLabel: 'Delete', destructive: true }
  );
  if (!ok) return false;
  try {
    await scriptExecutionService.deleteExecution(exec.id);
    return true;
  } catch (err) {
    toast.error('Could not delete run', message(err));
    return false;
  }
}

export async function copyRunText(kind: 'command' | 'output', exec: ScriptExecutionInfo) {
  try {
    const text =
      kind === 'command'
        ? exec.command
        : toTerminalText(
            isActive(exec)
              ? (await scriptExecutionService.getLiveOutput(exec.id)).join('')
              : exec.output
          );
    await navigator.clipboard.writeText(text);
    toast.success(kind === 'command' ? 'Command copied' : 'Output copied');
  } catch {
    toast.error('Could not copy');
  }
}
