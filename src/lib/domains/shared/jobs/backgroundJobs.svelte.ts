/**
 * App-wide registry of long-running work (disk scans, action/pipeline runs,
 * downloads). Features register what they start; `BackgroundJobsTray` renders it
 * above every page so progress stays visible while you navigate.
 */
import { listen } from '@tauri-apps/api/event';
import { getRunningRuns, onRunUpdates } from '$lib/domains/actions/runsService';
import { stopRun } from '$lib/domains/actions/runActions';
import type { RunSummary } from '$lib/domains/actions/types';
import type { ScanProgress } from '$lib/domains/disk/types';
import { fetchAllProjects } from '$lib/domains/projects/api/projectApi';
import { queryClient } from '$lib/domains/shared/query/queryClient';
import { queryKeys } from '$lib/domains/shared/query/keys';
import { runProjectName } from './jobText';

export interface BackgroundJob {
  id: string;
  kind: 'scan' | 'run' | 'download' | 'sync';
  title: string;
  detail?: string;
  /** The project a `run` job belongs to, when it can be told. */
  projectName?: string;
  /** 0-100; null/undefined = indeterminate */
  percent?: number | null;
  href?: string;
  /** The backend run behind a `run` job, so a page can tell whether its command is running. */
  run?: RunSummary;
  cancel?: () => void | Promise<void>;
}

class BackgroundJobs {
  items = $state<BackgroundJob[]>([]);

  upsert = (job: BackgroundJob) => {
    const i = this.items.findIndex((j) => j.id === job.id);
    if (i < 0) this.items = [...this.items, job];
    else this.items = this.items.map((j) => (j.id === job.id ? { ...j, ...job } : j));
  };

  patch = (id: string, p: Partial<BackgroundJob>) => {
    if (this.items.some((j) => j.id === id))
      this.items = this.items.map((j) => (j.id === id ? { ...j, ...p } : j));
  };

  remove = (id: string) => {
    if (this.items.some((j) => j.id === id)) this.items = this.items.filter((j) => j.id !== id);
  };

  /** Mirror the backend's running runs; returns teardown. Call once from the app shell. */
  start = (): (() => void) => {
    const sync = async () => {
      try {
        const runs = await getRunningRuns();
        // An action run records its folder, not its project: look the folder up, but only
        // when a run needs it, and a failed lookup must not hide the runs themselves.
        const projects = runs.some((r) => !r.projectName && r.workingDirectory)
          ? await queryClient
              .fetchQuery({ queryKey: queryKeys.projects.all, queryFn: fetchAllProjects })
              .catch(() => [])
          : [];
        const ids = new Set(runs.map((r) => `run:${r.id}`));
        for (const j of this.items) if (j.kind === 'run' && !ids.has(j.id)) this.remove(j.id);
        for (const r of runs) {
          const projectName = runProjectName(r, projects);
          this.upsert({
            id: `run:${r.id}`,
            kind: 'run',
            title: r.title,
            projectName,
            detail: projectName,
            // A plain action (dev server, test) has no measurable progress; 0% reads as stuck.
            percent: r.kind === 'action' ? null : (r.progress?.percent ?? null),
            // The run's own page (live output + Stop), for every kind.
            href: `/pipeline-runs/${r.id}`,
            run: r,
            // Callers (tray, project row) have already confirmed; return the promise so they can wait.
            cancel: async () => {
              await stopRun(r, { confirmed: true });
              await sync();
            },
          });
        }
      } catch {
        /* backend not ready / mobile shell without the command — try again next tick */
      }
    };
    void sync();
    const stopUpdates = onRunUpdates(sync);
    // Action runs don't emit pipeline events, so poll as well.
    const timer = setInterval(sync, 4000);

    // Scan progress arrives on a global event; the scan job itself is registered by its starter.
    const unScan = listen<ScanProgress>('scan://progress', ({ payload: p }) => {
      const counting = p.phase === 'counting';
      this.patch('scan', {
        detail: counting
          ? `Counting files… ${p.scannedFiles.toLocaleString()} found`
          : `${p.scannedFiles.toLocaleString()} / ${p.totalFiles.toLocaleString()} files`,
        percent:
          counting || p.totalFiles <= 0
            ? null
            : Math.min(100, (p.scannedFiles / p.totalFiles) * 100),
      });
    });

    return () => {
      stopUpdates();
      clearInterval(timer);
      void unScan.then((off) => off());
    };
  };
}

export const backgroundJobs = new BackgroundJobs();
