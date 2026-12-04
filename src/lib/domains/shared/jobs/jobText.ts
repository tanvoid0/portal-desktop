/** Wording for background jobs: which project a run belongs to, and how Stop reads. */
import { normalizePath } from '$lib/domains/projects/utils/nestProjects';

/**
 * The project a run belongs to. The backend names it when the run was started for a project;
 * an action run (a dev script, a test) only records its folder, so match that against the
 * project paths, exact folder, the same rule the project's Actions tab and the runs page use.
 */
export function runProjectName(
  run: { projectName?: string | null; workingDirectory?: string | null },
  projects: { name: string; path: string }[]
): string | undefined {
  if (run.projectName) return run.projectName;
  if (!run.workingDirectory) return undefined;
  const dir = normalizePath(run.workingDirectory);
  return projects.find((p) => normalizePath(p.path) === dir)?.name;
}

interface JobText {
  title: string;
  detail?: string;
  projectName?: string;
}

/** "npm run dev in apps": two runs of one command in different projects must read differently. */
export function jobLabel(job: JobText): string {
  return job.projectName ? `${job.title} in ${job.projectName}` : job.title;
}

/** The confirm shown before Stop ends a job. */
export function stopPrompt(job: JobText): { title: string; message: string } {
  // Without a project there is nothing to name; other jobs say how far along they are instead.
  const what = job.projectName || !job.detail ? jobLabel(job) : `${job.title} (${job.detail})`;
  return { title: `Stop ${jobLabel(job)}?`, message: `This ends ${what}. It cannot be resumed.` };
}
