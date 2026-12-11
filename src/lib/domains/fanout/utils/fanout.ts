import { isHiddenBackend, type ProviderOption } from '$lib/config/agents-tabs';
import { AI_CODER_PATH } from '$lib/config/ai-tabs';
import type { BackendInfo } from '$lib/domains/agents/generated/BackendInfo';
import { providerLabel } from '$lib/domains/agents/utils/switchProvider';
import { modelLabel } from '$lib/domains/coder/utils/modelChoices';
import type { ThreadStatus } from '$lib/domains/threads/generated';
import type {
  FanoutGroup,
  FanoutMember,
  FanoutMemberSpec,
  FanoutMemberState,
  FanoutRepoInfo,
} from '../generated';

export const MIN_MEMBERS = 2;
export const MAX_MEMBERS = 4;

/** The model select's value for "the provider's own default" (a model id is never this). */
export const DEFAULT_MODEL_VALUE = '__default__';

/** The compare page of one group. */
export function fanoutPath(groupId: string): string {
  return `${AI_CODER_PATH}/fanout/${encodeURIComponent(groupId)}`;
}

/** One model row of the launcher. */
export interface MemberRow {
  /** Stable across edits, for the keyed list. */
  id: string;
  backendId: string;
  /** null = the provider's default model. */
  model: string | null;
}

/** The providers a comparison can run on: installed agent CLIs that are on offer. */
export function fanoutProviders(backends: readonly BackendInfo[]): ProviderOption[] {
  return backends
    .filter((b) => b.available && !isHiddenBackend(b.id))
    .map((b) => ({ id: b.id, label: b.display_name }));
}

/** A provider's model ids (custom ones included, the backends list merges them), default first. */
export function modelOptions(
  backends: readonly BackendInfo[],
  backendId: string,
  defaultLabel: string
): { value: string; label: string }[] {
  const models = backends.find((b) => b.id === backendId)?.models ?? [];
  return [
    { value: DEFAULT_MODEL_VALUE, label: defaultLabel },
    ...models.map((m) => ({ value: m.id, label: m.label || m.id })),
  ];
}

/** Two rows to start from: the first two providers, or the one provider twice. */
export function defaultRows(providers: readonly ProviderOption[]): MemberRow[] {
  const first = providers[0];
  if (!first) return [];
  const second = providers[1] ?? first;
  return [
    { id: 'row-1', backendId: first.id, model: null },
    { id: 'row-2', backendId: second.id, model: null },
  ];
}

/** Why the rows cannot start yet, or null when they can. */
export function validateMembers(rows: readonly MemberRow[]): string | null {
  if (rows.length < MIN_MEMBERS) return `Pick at least ${MIN_MEMBERS} models to compare.`;
  if (rows.length > MAX_MEMBERS) return `Compare at most ${MAX_MEMBERS} models at a time.`;
  if (rows.some((r) => !r.backendId.trim())) return 'Pick a provider for every model.';
  return null;
}

/** What the backend takes: an empty or default model is null. */
export function toSpecs(rows: readonly MemberRow[]): FanoutMemberSpec[] {
  return rows.map((r) => ({
    backend_id: r.backendId.trim(),
    model: r.model?.trim() && r.model !== DEFAULT_MODEL_VALUE ? r.model.trim() : null,
  }));
}

/** What stops a folder from being copied: not a repository root, or nothing committed yet. */
export function repoProblem(info: FanoutRepoInfo): string | null {
  if (!info.is_repo) {
    return 'This folder is not the root of a git repository. Pick the folder that holds the .git directory.';
  }
  if (!info.has_commits) {
    return 'This repository has no commit yet. Make a first commit: each model starts from a commit.';
  }
  return null;
}

const files = (n: number) => (n === 1 ? '1 uncommitted file' : `${n} uncommitted files`);

/** The warning that the copies start from the last commit, or null when nothing is uncommitted. */
export function uncommittedNotice(
  dirtyFiles: number,
  head: string | null,
  branch: string | null
): string | null {
  if (dirtyFiles <= 0) return null;
  const from = head ? `${head}${branch ? ` on ${branch}` : ''}` : 'the last commit';
  return `${files(dirtyFiles)} will not be in the copies: each model starts from ${from}.`;
}

/** The same warning once the copies exist: past tense, from the group's own commit. */
export function groupUncommittedNotice(group: FanoutGroup): string | null {
  if (group.dirty_files <= 0) return null;
  return `${files(group.dirty_files)} in the repository were not copied: each model started from ${shortSha(group.base_sha)}.`;
}

export function shortSha(sha: string): string {
  return sha.slice(0, 8);
}

/** The folder's own name, for a heading. */
export function repoName(repoRoot: string): string {
  return repoRoot.split(/[\\/]/).filter(Boolean).pop() ?? repoRoot;
}

/** The first non-empty line of a prompt, cut to `max` characters. */
export function promptHeadline(prompt: string, max = 100): string {
  const line = prompt.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const text = line.trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** A prompt long enough to be worth folding on the compare page. */
export function isLongPrompt(prompt: string, lines = 3, chars = 280): boolean {
  return prompt.trim().split(/\r?\n/).length > lines || prompt.trim().length > chars;
}

export function modelCount(group: Pick<FanoutGroup, 'members'>): string {
  const n = group.members.length;
  return n === 1 ? '1 model' : `${n} models`;
}

/** The provider by its display name and the model as its list names it ("Sonnet"). */
export function memberParts(
  member: Pick<FanoutMember, 'backend_id' | 'model'>,
  backends: readonly BackendInfo[]
): { provider: string; model: string } {
  return {
    provider: providerLabel(backends, member.backend_id),
    model: modelLabel(
      { provider: member.backend_id, llmProvider: null, model: member.model },
      backends
    ),
  };
}

/** "Claude Code · Sonnet", for a sentence or an accessible name. */
export function memberLabel(
  member: Pick<FanoutMember, 'backend_id' | 'model'>,
  backends: readonly BackendInfo[]
): string {
  const { provider, model } = memberParts(member, backends);
  return `${provider} · ${model}`;
}

/** `fanout_get` rejects with "not found" once the comparison is finished or was removed. */
export function isGroupGone(message: string): boolean {
  return /not found/i.test(message);
}

/** Nothing is left to decide: every copy that is still around was kept. */
export function isGroupDone(group: Pick<FanoutGroup, 'members'>): boolean {
  return group.members.every((m) => m.state === 'kept');
}

/**
 * A copy still being made or removed: the group is read again until it settles. A discard that
 * stopped with an error will not move by itself (it waits for Retry), so it is not polled.
 */
export function needsPolling(group: Pick<FanoutGroup, 'members'> | undefined | null): boolean {
  return !!group?.members.some(
    (m) => m.state === 'starting' || (m.state === 'discarding' && !m.error)
  );
}

/** Copies that were not kept: what "Discard all" and "Keep, discard others" remove. */
export function notKept(group: Pick<FanoutGroup, 'members'>): FanoutMember[] {
  return group.members.filter((m) => m.state !== 'kept');
}

export interface MemberBadge {
  label: string;
  variant: 'default' | 'secondary' | 'destructive' | 'outline';
}

/** The status chip of a column: the copy's own state, then what its live thread is doing. */
export function memberBadge(
  state: FanoutMemberState,
  hasError: boolean,
  thread: ThreadStatus | null
): MemberBadge {
  if (state === 'kept') return { label: 'Kept', variant: 'default' };
  if (state === 'discarding') {
    return hasError
      ? { label: 'Could not discard', variant: 'destructive' }
      : { label: 'Discarding', variant: 'secondary' };
  }
  if (state === 'starting') return { label: 'Starting', variant: 'secondary' };
  switch (thread) {
    case 'running':
      return { label: 'Running', variant: 'default' };
    case 'waiting':
      return { label: 'Waiting for you', variant: 'outline' };
    case 'error':
      return { label: 'Error', variant: 'destructive' };
    case 'idle':
      return { label: 'Finished', variant: 'secondary' };
    default:
      return { label: 'Loading', variant: 'outline' };
  }
}

/** The 2xl column count, as whole class names so Tailwind finds them. */
export function wideColumns(count: number): string {
  if (count >= 4) return '2xl:grid-cols-4';
  if (count === 3) return '2xl:grid-cols-3';
  return '2xl:grid-cols-2';
}
