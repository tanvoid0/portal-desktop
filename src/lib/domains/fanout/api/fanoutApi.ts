import { invokeClient } from '$lib/utils/invokeClient';
import type { FanoutGroup, FanoutMemberSpec, FanoutRepoInfo } from '../generated';

export interface FanoutStartInput {
  repoRoot: string;
  prompt: string;
  /** 2 to 4 models. */
  members: FanoutMemberSpec[];
  /** The commit every copy starts from; the repository's HEAD when omitted. */
  baseRef?: string | null;
  /** Run each in its provider's "accept edits" mode (shell commands still ask). Default on. */
  acceptEdits?: boolean;
}

/**
 * Thin wrapper over the `fanout_*` commands: one prompt on several models, each in a git
 * worktree of its own. The generated types are the wire shape, so nothing is mapped.
 */
export const fanoutApi = {
  /** Whether the folder is a repository with a commit to copy, and what is uncommitted in it. */
  inspectRepo(repoRoot: string): Promise<FanoutRepoInfo> {
    return invokeClient.post<FanoutRepoInfo>('fanout_inspect_repo', { repoRoot });
  },

  /**
   * Makes the worktrees and starts the CLIs, which takes several seconds. All or nothing: a
   * failure names the model that failed.
   */
  start(input: FanoutStartInput): Promise<FanoutGroup> {
    return invokeClient.post<FanoutGroup>('fanout_start', {
      repoRoot: input.repoRoot,
      prompt: input.prompt,
      members: input.members,
      baseRef: input.baseRef ?? null,
      acceptEdits: input.acceptEdits ?? true,
    });
  },

  /** Comparisons with a copy still to decide on, newest first. */
  list(): Promise<FanoutGroup[]> {
    return invokeClient.post<FanoutGroup[]>('fanout_list', {});
  },

  /** Rejects when the group does not exist (it was finished or deleted). */
  get(groupId: string): Promise<FanoutGroup> {
    return invokeClient.post<FanoutGroup>('fanout_get', { groupId });
  },

  /** Keeps one copy; Portal never merges it. `null` back = nothing is left to decide on. */
  keep(memberId: string, discardOthers = false): Promise<FanoutGroup | null> {
    return invokeClient.post<FanoutGroup | null>('fanout_keep', { memberId, discardOthers });
  },

  /**
   * Removes one copy's thread, worktree and branch, or (no `memberId`) every copy not kept. A copy
   * that cannot be removed stays `discarding` with its `error`. `null` back = nothing is left.
   */
  discard(groupId: string, memberId: string | null = null): Promise<FanoutGroup | null> {
    return invokeClient.post<FanoutGroup | null>('fanout_discard', { groupId, memberId });
  },
};
