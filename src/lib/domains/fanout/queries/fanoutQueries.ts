import { createMutation, useQueryClient } from '@tanstack/svelte-query';
import { logger } from '$lib/domains/shared/services/logger';
import { queryKeys } from '$lib/domains/shared/query/keys';
import { fanoutApi, type FanoutStartInput } from '../api/fanoutApi';
import type { FanoutGroup } from '../generated';

/** Comparisons with a copy still to decide on. Read again whenever the launcher is shown. */
export const fanoutListQuery = () => ({
  queryKey: queryKeys.fanout.list,
  queryFn: () => fanoutApi.list(),
  staleTime: 0,
});

/** One comparison. Rejects once it is gone, so the page can say so. */
export const fanoutGroupQuery = (groupId: string) => ({
  queryKey: queryKeys.fanout.group(groupId),
  queryFn: () => fanoutApi.get(groupId),
});

/** What is in a folder: a repository with a commit, and how much is uncommitted. Never reused. */
export const fanoutRepoQuery = (repoRoot: string) => ({
  queryKey: queryKeys.fanout.repo(repoRoot),
  queryFn: () => fanoutApi.inspectRepo(repoRoot),
  staleTime: 0,
});

export interface FanoutKeepInput {
  groupId: string;
  memberId: string;
  discardOthers?: boolean;
}

export interface FanoutDiscardInput {
  groupId: string;
  /** null = every copy not kept. */
  memberId?: string | null;
}

/**
 * Start, keep and discard. Each one moves threads and worktrees, so the lists that show them are
 * read again. A call that leaves nothing to decide (`null`) does not read its group again, since
 * that only fails: the caller leaves the page. Call in a component's script.
 */
export function createFanoutMutations() {
  const client = useQueryClient();

  /** The comparison lists and the thread lists (a copy is a thread). */
  function refreshLists() {
    void client.invalidateQueries({ queryKey: queryKeys.fanout.list });
    void client.invalidateQueries({ queryKey: queryKeys.threads.list });
    void client.invalidateQueries({ queryKey: queryKeys.agents.sessions });
  }

  function settled(group: FanoutGroup | null, groupId: string) {
    if (group) client.setQueryData(queryKeys.fanout.group(groupId), group);
    refreshLists();
  }

  /** A failed keep or discard may have changed a copy (`discarding`, with its error). */
  function readAgain(groupId: string) {
    void client.invalidateQueries({ queryKey: queryKeys.fanout.group(groupId) });
    refreshLists();
  }

  const start = createMutation(() => ({
    mutationFn: (input: FanoutStartInput) => fanoutApi.start(input),
    onSuccess: (group: FanoutGroup) => settled(group, group.id),
    onError: (e: unknown, input: FanoutStartInput) => {
      logger.error('Starting the comparison failed', {
        error: e,
        repoRoot: input.repoRoot,
        members: input.members,
      });
      refreshLists();
    },
  }));

  const keep = createMutation(() => ({
    mutationFn: (v: FanoutKeepInput) => fanoutApi.keep(v.memberId, v.discardOthers ?? false),
    onSuccess: (group: FanoutGroup | null, v: FanoutKeepInput) => settled(group, v.groupId),
    onError: (e: unknown, v: FanoutKeepInput) => {
      logger.error('Keeping a copy failed', { error: e, ...v });
      readAgain(v.groupId);
    },
  }));

  const discard = createMutation(() => ({
    mutationFn: (v: FanoutDiscardInput) => fanoutApi.discard(v.groupId, v.memberId ?? null),
    onSuccess: (group: FanoutGroup | null, v: FanoutDiscardInput) => settled(group, v.groupId),
    onError: (e: unknown, v: FanoutDiscardInput) => {
      logger.error('Discarding a copy failed', { error: e, ...v });
      readAgain(v.groupId);
    },
  }));

  return { start, keep, discard };
}
