import { PORTAL_PROVIDER, PORTAL_PROVIDER_LABEL } from '$lib/config/agents-tabs';
import type { ThreadSummary } from '$lib/domains/threads/generated';
import type { CoderThread, CoderThreadKind } from '../types.js';

/** A sub-agent's thread is reached from its coordinator, not listed beside it (as Portal's list did). */
export const isListed = (s: Pick<ThreadSummary, 'kind'>): boolean => s.kind !== 'sub-agent';

/** A thread is "working" while a turn runs or waits on a human (approval, question). */
export function isWorking(status: string | undefined): boolean {
  return status === 'running' || status === 'waiting';
}

/** Display name of a provider: the Agent Platform's, or the backend's, falling back to its id. */
export function providerLabel(
  provider: string,
  backends: ReadonlyArray<{ id: string; display_name: string }>
): string {
  if (provider === PORTAL_PROVIDER) return PORTAL_PROVIDER_LABEL;
  return backends.find((b) => b.id === provider)?.display_name ?? provider;
}

const KINDS: readonly string[] = [
  'session',
  'coordinator',
  'sub-agent',
] satisfies CoderThreadKind[];

/** One sidebar row from the hub's thread list, the same shape for every provider. */
export function summaryToRow(
  s: ThreadSummary,
  backends: ReadonlyArray<{ id: string; display_name: string }> = []
): CoderThread {
  return {
    id: s.id,
    title: s.title,
    workspace_root: s.workspace_root,
    project_id: s.project_id,
    model: s.model,
    llm_provider: s.llm_provider,
    messages: [],
    thread_kind: (KINDS.includes(s.kind) ? s.kind : 'session') as CoderThreadKind,
    created_at: s.created_at,
    updated_at: s.updated_at,
    message_count: s.message_count,
    provider: s.provider,
    provider_label: providerLabel(s.provider, backends),
    status: s.status,
  };
}

/** Ids of the rows that belong in the Working section. */
export function workingIds(rows: readonly CoderThread[]): Set<string> {
  return new Set(rows.filter((r) => isWorking(r.status)).map((r) => r.id));
}

/** The provider chips: only the providers that have threads, in first-seen order, with counts. */
export function engineOptions(
  rows: readonly CoderThread[]
): Array<{ value: string; label: string; count: number }> {
  const seen = new Map<string, { label: string; count: number }>();
  for (const r of rows) {
    const id = r.provider;
    if (!id) continue;
    const entry = seen.get(id);
    if (entry) entry.count += 1;
    else seen.set(id, { label: r.provider_label ?? id, count: 1 });
  }
  return [...seen.entries()].map(([value, { label, count }]) => ({ value, label, count }));
}
