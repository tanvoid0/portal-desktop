import type { Project } from '$lib/domains/projects/types';
import type { CoderThread } from '../types.js';

/** Bucket for sessions with no workspace path, so they can still be opened or deleted. */
export const UNKNOWN_FOLDER = '(unknown folder)';

export interface ProjectWorkspace {
  path: string;
  label: string;
  projectId?: string;
  threads: CoderThread[];
}

export type SessionSortKey =
  | 'updated_desc'
  | 'updated_asc'
  | 'messages_desc'
  | 'messages_asc'
  | 'title_asc'
  | 'title_desc'
  | 'project_asc';

export type SessionStatusFilter = 'all' | 'running' | 'queued' | 'idle';

export interface SessionListFilters {
  search: string;
  project: string;
  /** Portal project id — preferred over path when set. */
  projectId: string;
  status: SessionStatusFilter;
  /** The LLM provider behind a thread (anthropic, openai, …). */
  provider: string;
  /** The engine that runs it: `portal` or an agent backend id. */
  engine: string;
  sort: SessionSortKey;
}

export interface ProjectOption {
  value: string;
  label: string;
  count: number;
}

export const DEFAULT_SESSION_FILTERS: SessionListFilters = {
  search: '',
  project: 'all',
  projectId: 'all',
  status: 'all',
  provider: 'all',
  engine: 'all',
  sort: 'updated_desc',
};

export const SORT_OPTIONS = [
  { value: 'updated_desc', label: 'Recently updated' },
  { value: 'updated_asc', label: 'Oldest updated' },
  { value: 'messages_desc', label: 'Most messages' },
  { value: 'messages_asc', label: 'Fewest messages' },
  { value: 'title_asc', label: 'Title A–Z' },
  { value: 'title_desc', label: 'Title Z–A' },
  { value: 'project_asc', label: 'Project A–Z' },
] as const;

export const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'running', label: 'Running' },
  { value: 'queued', label: 'Queued' },
  { value: 'idle', label: 'Idle' },
] as const;

export function workspaceFolderName(root: string): string {
  return (root ?? '').split(/[/\\]/).filter(Boolean).pop() ?? root ?? '';
}

export function getMessageCount(thread: CoderThread): number {
  return (
    thread.message_count ??
    thread.messages.filter((m) => m.role === 'user' || m.role === 'assistant').length
  );
}

export function extractProjectOptions(threads: CoderThread[]): ProjectOption[] {
  const map = new Map<string, { label: string; count: number }>();
  for (const t of threads) {
    const root = t.workspace_root ?? '';
    if (!root) continue;
    const label = workspaceFolderName(root);
    const existing = map.get(root);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(root, { label, count: 1 });
    }
  }
  return [...map.entries()]
    .map(([value, { label, count }]) => ({
      value,
      label: `${label} (${count})`,
      count,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

export function extractProviderOptions(
  threads: CoderThread[]
): Array<{ value: string; label: string }> {
  const counts = new Map<string, number>();
  for (const t of threads) {
    const provider = t.llm_provider ?? t.model;
    if (!provider) continue;
    counts.set(provider, (counts.get(provider) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(([value, count]) => ({ value, label: `${value} (${count})` }));
}

export function sessionStatus(
  threadId: string,
  runningThreadIds: Set<string>,
  queuedCount: number
): SessionStatusFilter {
  if (runningThreadIds.has(threadId)) return 'running';
  if (queuedCount > 0) return 'queued';
  return 'idle';
}

function compareSessions(
  a: CoderThread,
  b: CoderThread,
  sort: SessionSortKey,
  runningThreadIds: Set<string>
): number {
  switch (sort) {
    case 'updated_asc':
      return (a.updated_at || '').localeCompare(b.updated_at || '');
    case 'messages_desc':
      return getMessageCount(b) - getMessageCount(a);
    case 'messages_asc':
      return getMessageCount(a) - getMessageCount(b);
    case 'title_asc':
      return (a.title ?? '').localeCompare(b.title ?? '', undefined, {
        sensitivity: 'base',
      });
    case 'title_desc':
      return (b.title ?? '').localeCompare(a.title ?? '', undefined, {
        sensitivity: 'base',
      });
    case 'project_asc': {
      const projectCompare = workspaceFolderName(a.workspace_root).localeCompare(
        workspaceFolderName(b.workspace_root),
        undefined,
        { sensitivity: 'base' }
      );
      if (projectCompare !== 0) return projectCompare;
      return (b.updated_at || '').localeCompare(a.updated_at || '');
    }
    case 'updated_desc':
    default: {
      const aRunning = runningThreadIds.has(a.id);
      const bRunning = runningThreadIds.has(b.id);
      if (aRunning !== bRunning) return aRunning ? -1 : 1;
      return (b.updated_at || '').localeCompare(a.updated_at || '');
    }
  }
}

export function filterAndSortSessions(
  threads: CoderThread[],
  filters: SessionListFilters,
  runningThreadIds: Set<string>,
  queuedCountFor?: (id: string) => number
): CoderThread[] {
  let result = [...threads];

  const q = filters.search.trim().toLowerCase();
  if (q) {
    result = result.filter((t) => {
      const title = (t.title ?? '').toLowerCase();
      const root = (t.workspace_root ?? '').toLowerCase();
      const provider = (t.llm_provider ?? t.model ?? '').toLowerCase();
      return title.includes(q) || root.includes(q) || provider.includes(q);
    });
  }

  if (filters.project !== 'all') {
    result = result.filter((t) => {
      if (filters.projectId !== 'all' && t.project_id != null) {
        return String(t.project_id) === filters.projectId;
      }
      return t.workspace_root === filters.project;
    });
  } else if (filters.projectId !== 'all') {
    result = result.filter(
      (t) => t.project_id != null && String(t.project_id) === filters.projectId
    );
  }

  if (filters.provider !== 'all') {
    result = result.filter((t) => (t.llm_provider ?? t.model ?? '') === filters.provider);
  }

  if (filters.engine !== 'all') {
    result = result.filter((t) => t.provider === filters.engine);
  }

  if (filters.status !== 'all') {
    result = result.filter((t) => {
      const queued = queuedCountFor?.(t.id) ?? 0;
      return sessionStatus(t.id, runningThreadIds, queued) === filters.status;
    });
  }

  result.sort((a, b) => compareSessions(a, b, filters.sort, runningThreadIds));
  return result;
}

export function hasActiveFilters(filters: SessionListFilters): boolean {
  return (
    filters.search.trim() !== '' ||
    filters.project !== 'all' ||
    filters.projectId !== 'all' ||
    filters.status !== 'all' ||
    filters.provider !== 'all' ||
    filters.engine !== 'all' ||
    filters.sort !== 'updated_desc'
  );
}

/** Group threads by workspace path, merging portal projects with orphan paths. */
/**
 * Group sessions by workspace, ordering the groups by the same sort used inside
 * them.
 *
 * Groups used to be ordered by label unconditionally, so a workspace you had
 * just worked in sat wherever the alphabet put it and had to be scrolled to
 * every time — and picking "Recently updated" reordered the sessions inside each
 * group while leaving the groups themselves alphabetical.
 */
export function groupSessionsByProject(
  threads: CoderThread[],
  projects: Project[],
  sort: SessionSortKey = 'updated_desc',
  runningThreadIds: Set<string> = new Set()
): ProjectWorkspace[] {
  const byPath = new Map<string, CoderThread[]>();

  for (const t of threads) {
    let path = t.workspace_root ?? '';
    if (t.project_id != null) {
      const fromId = projects.find((p) => p.id === String(t.project_id));
      if (fromId) path = fromId.path;
    }
    if (!path) path = UNKNOWN_FOLDER;
    const list = byPath.get(path) ?? [];
    list.push(t);
    byPath.set(path, list);
  }

  const result: ProjectWorkspace[] = [];
  const seen = new Set<string>();

  for (const p of projects) {
    // One row per folder. The row key, the expanded / order / active state and the session
    // buckets above are all by path, and the list resolves a row back to its project by path,
    // so a second project at the same path (the database does not forbid it) was never
    // separately reachable. It only added a row with the same key, which crashed the keyed
    // `{#each}` with each_key_duplicate, and showed the same sessions twice.
    if (seen.has(p.path)) continue;
    seen.add(p.path);
    result.push({
      path: p.path,
      label: p.name,
      projectId: p.id,
      threads: byPath.get(p.path) ?? [],
    });
  }

  for (const [path, pathThreads] of byPath) {
    if (seen.has(path)) continue;
    result.push({
      path,
      label: workspaceFolderName(path),
      threads: pathThreads,
    });
  }

  const byLabel = (a: ProjectWorkspace, b: ProjectWorkspace) =>
    a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });

  // The name-based sorts are about the workspace name, so order groups by label.
  if (sort === 'title_asc' || sort === 'project_asc') return result.sort(byLabel);
  if (sort === 'title_desc') return result.sort((a, b) => byLabel(b, a));

  // Activity-based sorts: rank each group by its own top session under the same
  // comparator, so the group order agrees with the order inside the groups.
  // Computed once per group rather than inside the comparator — sorting threads
  // per comparison would be O(n² log n).
  const top = new Map<string, CoderThread | undefined>();
  for (const w of result) {
    top.set(w.path, sortThreadsForWorkspace(w.threads, sort, runningThreadIds)[0]);
  }

  return result.sort((a, b) => {
    const ta = top.get(a.path);
    const tb = top.get(b.path);
    // A workspace with no sessions has no activity to rank, so it sinks below
    // the ones that do instead of outranking an active workspace.
    if (!ta || !tb) return ta === tb ? byLabel(a, b) : ta ? -1 : 1;
    return compareSessions(ta, tb, sort, runningThreadIds) || byLabel(a, b);
  });
}

export function sortThreadsForWorkspace(
  threads: CoderThread[],
  sort: SessionSortKey,
  runningThreadIds: Set<string>
): CoderThread[] {
  return [...threads].sort((a, b) => compareSessions(a, b, sort, runningThreadIds));
}

/**
 * Sidebar tier: with sessions before without, starred before the rest. Rows can only be
 * moved by hand within a tier — the sort would undo a move across one.
 */
export function workspaceTier(workspace: ProjectWorkspace, starred: boolean): number {
  return (workspace.threads.length ? 0 : 2) + (starred ? 0 : 1);
}

/**
 * By tier, then the order set by hand. Rows never placed by hand come first in their tier,
 * in the order the list already had, so a new workspace does not sink to the bottom.
 */
export function arrangeWorkspaces(
  workspaces: ProjectWorkspace[],
  isStarred: (workspace: ProjectWorkspace) => boolean,
  order: string[]
): ProjectWorkspace[] {
  const manual = (w: ProjectWorkspace) => order.indexOf(w.path);
  return [...workspaces].sort(
    (a, b) =>
      workspaceTier(a, isStarred(a)) - workspaceTier(b, isStarred(b)) || manual(a) - manual(b)
  );
}

/** `paths` with the entry at `from` moved to `to`. */
export function movePath(paths: string[], from: number, to: number): string[] {
  const next = [...paths];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
