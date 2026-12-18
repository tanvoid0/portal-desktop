import { untrack } from 'svelte';
import { goto } from '$app/navigation';
import { toast } from '$lib/utils/toast';
import { confirmAction } from '$lib/utils/confirm';
import type { Project } from '$lib/domains/projects/types';
import {
  actions,
  type UnifiedAction,
  type UnifiedWorkflow,
  type ActionRunResult,
  type ActionSource,
} from '$lib/domains/actions';
import { queryClient } from '$lib/domains/shared/query';
import { queryKeys } from '$lib/domains/shared/query/keys';
import { logger } from '$lib/domains/shared/services/logger';
import {
  fetchAllProjects,
  setProjectPackageManagerOverride,
} from '$lib/domains/projects/api/projectApi';
import { coderSession } from '$lib/domains/coder/state/coderSession.svelte.js';
import { npmDefaultCommand } from '../defaults';
import {
  failedActionSource,
  failureLine,
  hardCodedCommandHint,
  summarizeFailure,
} from '../failure';
import { releaseRisk } from '../releaseGuard';
import { isActive } from '../runActions';
import { isProjectRun } from '../projectScope';
import { pickRunSelection } from '../stepGraph';
import { getRecentRuns, getRunningRuns, onRunUpdates } from '../runsService';
import type { ProjectAutomationProfile, RunSummary } from '../types';
import {
  diagnose,
  generatePipeline,
  getDoctorRun,
  getGenerateRun,
  resetDoctorRun,
  verifyProposal,
} from './doctor.svelte';

export type SourceFilter = 'all' | ActionSource;

const log = logger.createScoped('ProjectActions');

/**
 * Catalog / run / history state of ProjectActionsPanel. Construct during
 * component init (registers $effects); pass a getter so props stay reactive.
 */
export class ProjectActionsState {
  loading = $state(true);
  running = $state(false);
  actionsList = $state<UnifiedAction[]>([]);
  workflows = $state<UnifiedWorkflow[]>([]);
  warnings = $state<string[]>([]);
  filePath = $state<string | undefined>();
  // The catalog's profile: what the default actions were built from.
  private profile = $state.raw<ProjectAutomationProfile | undefined>();
  sourceFilter = $state<SourceFilter>('all');
  selected = $state<Set<string>>(new Set());
  lastResult = $state<ActionRunResult | null>(null);
  runHistory = $state<RunSummary[]>([]);
  historyLoading = $state(false);
  settingPackageManager = $state(false);
  // The run shown in the detail card; it loads and live-polls itself (QA-130).
  selectedRunId = $state<string | null>(null);
  runTerminal = $state(false);
  // Stage 4 — requirement-driven pipeline generation.
  requirement = $state('');

  private seenProjectId: string | number | undefined;
  // Every registered project's folder: a run in a nested one is that project's alone.
  private registeredPaths: string[] = [];
  // The user clicked a tree node during the run: stop auto-following steps.
  pinnedRun = false;
  // A release confirm is open: ignore further Run clicks.
  private asking = false;

  private get project() {
    return this.props().project;
  }

  selectedKind = $derived(this.runHistory.find((r) => r.id === this.selectedRunId)?.kind);
  doctorRun = $derived(getDoctorRun(this.project.id));
  doctorBusy = $derived(
    this.doctorRun.status === 'diagnosing' || this.doctorRun.status === 'verifying'
  );
  // Doctor state outlives this component (QA-156): back from Coder mid-run, the
  // card still shows the failure being worked on.
  private rawFailure = $derived(this.lastResult?.failure ?? this.doctorRun.failure);
  shownFailureSource = $derived(
    this.rawFailure && failedActionSource(this.actionsList, this.rawFailure.actionId)
  );
  // The failed default action as npm would build it: decides the switch and the hint.
  shownFailureNpmCommand = $derived(
    this.rawFailure && this.profile
      ? npmDefaultCommand(this.profile, this.rawFailure.actionId)
      : undefined
  );
  // The hint is corrected here so the card and the doctor's message agree.
  shownFailure = $derived.by(() => {
    const failure = this.rawFailure;
    if (!failure) return failure;
    const hint = hardCodedCommandHint(
      failure,
      this.shownFailureSource,
      this.shownFailureNpmCommand
    );
    return hint ? { ...failure, hint } : failure;
  });
  // Names the run and the step that broke, once the catalog is loaded (ids before that).
  shownFailureSummary = $derived(
    this.shownFailure && summarizeFailure(this.shownFailure, this.actionsList, this.workflows)
  );
  genRun = $derived(getGenerateRun(this.project.id));
  genRunning = $derived(
    this.genRun.status === 'generating' ||
      this.genRun.status === 'validating' ||
      this.genRun.status === 'previewing'
  );
  filteredActions = $derived(
    this.sourceFilter === 'all'
      ? this.actionsList
      : this.actionsList.filter((a) => a.source === this.sourceFilter)
  );
  filteredWorkflows = $derived(
    this.sourceFilter === 'all'
      ? this.workflows
      : this.workflows.filter((w) => w.source === this.sourceFilter)
  );

  constructor(private props: () => { project: Project; enabled: boolean }) {
    // Keep history live while the tab is open: poll the (cheap) running set and
    // reload silently only when a run starts or finishes — fast while runs are
    // active, slow when idle so runs started elsewhere still appear.
    $effect(() => {
      if (!this.props().enabled || !this.project?.id) return;
      return onRunUpdates(() => void this.loadHistory({ silent: true }));
    });

    $effect(() => {
      if (!this.props().enabled || !this.project?.id) return;
      const delay = this.runHistory.some(isActive) ? 2000 : 5000;
      const timer = setInterval(async () => {
        try {
          const running = new Set(
            (await getRunningRuns()).filter(this.isProjectExecution).map((e) => e.id)
          );
          const known = new Set(this.runHistory.filter(isActive).map((e) => e.id));
          const changed =
            [...known].some((id) => !running.has(id)) || [...running].some((id) => !known.has(id));
          if (changed) void this.loadHistory({ silent: true });
        } catch {
          // best-effort; Refresh still works
        }
      }, delay);
      return () => clearInterval(timer);
    });

    $effect(() => {
      const projectId = this.project?.id;
      const isEnabled = this.props().enabled;
      if (!isEnabled || !projectId) return;
      // Only re-fetch when the project id / tab enablement changes —
      // not when the project object identity updates from query refetches.
      untrack(() => {
        // The panel is reused across /projects/[id] navigations: drop the previous
        // project's failure/selection so Diagnose never runs A's failure against B.
        if (this.seenProjectId !== undefined && this.seenProjectId !== projectId) {
          this.lastResult = null;
          this.selectedRunId = null;
          this.selected = new Set();
          this.requirement = '';
        }
        this.seenProjectId = projectId;
        void this.loadCatalog();
        void this.loadHistory();
      });
    });
  }

  generate = async () => {
    if (this.genRunning || !this.requirement.trim()) return;
    await generatePipeline(this.project, this.requirement);
    // Pick up the new/changed actions the agent wrote.
    await this.loadCatalog({ silent: true });
    await this.loadHistory();
    const run = getGenerateRun(this.project.id);
    if (run.status === 'done') toast.success('Pipeline generated — review the changes in Coder');
    else if (run.status === 'failed' && run.message) toast.error(run.message);
  };

  openThread = async (id: string) => {
    await coderSession.selectThread(id);
    void goto('/ai/coder');
  };

  diagnoseFailure = async (f: NonNullable<typeof this.shownFailure>) => {
    const verify = await diagnose(this.project, f);
    if (verify) {
      // Reflect the verify run as the latest result; on success the
      // "Run failed" card clears because verify.failure is undefined.
      this.lastResult = verify;
      const ls = verify.steps.find((s) => s.executionId);
      if (ls?.executionId) this.openExecution(ls.executionId);
      if (verify.success) toast.success('Doctor fixed it — review the changes in Coder');
    }
    const after = getDoctorRun(this.project.id);
    if (after.unavailable && after.message) toast.error(after.message);
    await this.loadHistory();
  };

  verifyFix = async () => {
    const verify = await verifyProposal(this.project);
    if (verify) {
      this.lastResult = verify;
      const ls = verify.steps.find((s) => s.executionId);
      if (ls?.executionId) this.openExecution(ls.executionId);
      if (verify.success) toast.success('Verified — review the changes in Coder');
    }
    await this.loadHistory();
  };

  isProjectExecution = (exec: RunSummary): boolean => {
    if (exec.projectId) return String(exec.projectId) === String(this.project.id);
    // A fanned-out foreach node runs from <project>/<cwd>, so "inside" counts too.
    return isProjectRun(exec.workingDirectory, this.project.path, this.registeredPaths);
  };

  /** From the projects query cache (refetched when stale); on failure the last list stands. */
  private loadRegisteredPaths = async () => {
    try {
      const projects = await queryClient.fetchQuery({
        queryKey: queryKeys.projects.all,
        queryFn: fetchAllProjects,
      });
      this.registeredPaths = projects.map((p) => p.path);
    } catch (err) {
      log.warn('Could not list projects to scope the run history', { error: String(err) });
    }
  };

  loadCatalog = async (opts?: { silent?: boolean; project?: Project }) => {
    if (!this.props().enabled) return;
    const silent = opts?.silent ?? this.actionsList.length > 0;
    if (!silent) this.loading = true;
    try {
      const catalog = await actions.catalogForProject(opts?.project ?? this.project);
      this.actionsList = catalog.actions;
      this.workflows = catalog.workflows;
      this.warnings = catalog.warnings;
      this.filePath = catalog.filePath;
      this.profile = catalog.profile;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load actions catalog');
    } finally {
      this.loading = false;
    }
  };

  /**
   * Pins the package manager this project's Actions run with, or (null) goes
   * back to the detected one. Resolves false when it could not be saved.
   */
  setPackageManager = async (packageManager: string | null): Promise<boolean> => {
    if (this.settingPackageManager) return false;
    const project = this.project;
    this.settingPackageManager = true;
    try {
      const saved = await setProjectPackageManagerOverride(Number(project.id), packageManager);
      if (!saved) throw new Error('Project not found');
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
      // The panel is reused across projects: leave another project's state alone.
      if (this.project.id !== project.id) return true;
      // Every command changes with the manager, and the old failure was its preflight.
      this.lastResult = null;
      resetDoctorRun(project.id);
      await this.loadCatalog({ silent: true, project: saved });
      toast.success(
        packageManager
          ? `Actions now run with ${packageManager}`
          : 'Actions use the detected package manager'
      );
      return true;
    } catch (err) {
      log.error('Failed to change the package manager', err);
      toast.error(
        'Could not change the package manager',
        err instanceof Error ? err.message : String(err)
      );
      return false;
    } finally {
      this.settingPackageManager = false;
    }
  };

  loadHistory = async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) this.historyLoading = true;
    try {
      const [recent] = await Promise.all([getRecentRuns(50), this.loadRegisteredPaths()]);
      this.runHistory = recent.filter(this.isProjectExecution);
    } catch {
      // history is best-effort
    } finally {
      if (!opts?.silent) this.historyLoading = false;
    }
  };

  openExecution = (executionId: string, opts?: { terminal?: boolean }) => {
    this.selectedRunId = executionId;
    this.runTerminal = !!opts?.terminal;
  };

  toggleSelect = (id: string) => {
    const next = new Set(this.selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selected = next;
  };

  runSelected = async () => {
    const ids = [...this.selected];
    if (ids.length === 0) {
      toast.info('Select one or more actions to run');
      return;
    }
    await this.runTarget(ids.length === 1 ? ids[0]! : ids);
  };

  /** QA-201: ask before a run that could publish. False: do not run. */
  private async confirmRelease(target: string | string[]): Promise<boolean> {
    const project = this.project;
    const risk = releaseRisk(await actions.forProject(project).catalog(), target);
    if (!risk) return true;
    const why =
      risk.kind === 'workflow'
        ? `“${risk.name}” is a release workflow. Run from here, it does not get the Release tab’s version, environment or dry-run settings`
        : `“${risk.name}” is part of this project’s release. Run from here, it skips the earlier release steps and the Release tab’s settings`;
    const ok = await confirmAction(`${why}, and it may publish for real.`, 'Run release?', {
      confirmLabel: 'Run anyway',
      destructive: true,
    });
    // The panel is reused across projects: never run this target on another one.
    return ok && this.project.id === project.id;
  }

  // The name the catalog shows for a run target (a workflow or an action), the id before it loads.
  private targetName(target: string): string {
    return (
      this.workflows.find((w) => w.id === target)?.name ??
      this.actionsList.find((x) => x.id === target)?.name ??
      target
    );
  }

  runTarget = async (target: string | string[], event?: Event) => {
    event?.preventDefault();
    event?.stopPropagation();
    if (this.running || this.asking) return;

    // Not `running` yet: nothing runs while the question is open.
    this.asking = true;
    try {
      if (!(await this.confirmRelease(target))) return;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return;
    } finally {
      this.asking = false;
    }

    this.running = true;
    this.pinnedRun = false;
    this.lastResult = null;
    resetDoctorRun(this.project.id);
    try {
      const result = await actions.forProject(this.project).run(target, {
        // Surface the run the moment its process spawns — not after it finishes.
        onStepStart: ({ executionId, workflowRunId }) => {
          // Show the new step's row in the tree now, not on the next poll.
          if (workflowRunId)
            void queryClient.invalidateQueries({
              queryKey: queryKeys.actions.workflowRun(workflowRunId),
            });
          if (!this.pinnedRun) this.openExecution(executionId);
          void this.loadHistory();
        },
      });
      this.lastResult = result;
      // Prefer showing the script execution record (has persisted output)
      const pick = pickRunSelection(result.steps);
      if (this.pinnedRun) {
        // keep the user's own selection
      } else if (pick) {
        this.openExecution(pick);
      } else {
        this.selectedRunId = null;
      }
      if (result.steps.some((s) => s.status === 'cancelled')) {
        // Stopped by the user — stopRun already said so; not a failure.
      } else if (result.success) {
        toast.success(
          typeof target === 'string'
            ? `Ran ${this.targetName(target)}`
            : `Ran ${target.length} actions`,
          result.remoteRunId ? `Remote: ${result.remoteRunId}` : undefined
        );
      } else {
        // Short + auto-dismissing: the failure card / run details carry the output.
        toast.error(
          typeof target === 'string' ? `${this.targetName(target)} failed` : 'Run failed',
          failureLine(result),
          { duration: 5000 }
        );
      }
      await this.loadHistory();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      this.running = false;
    }
  };
}
