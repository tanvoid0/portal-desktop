import { keepPreviousData } from '@tanstack/svelte-query';
import { invokeClient } from '$lib/utils/invokeClient';
import { queryKeys } from '$lib/domains/shared/query/keys';
import { MENTION_LIMIT } from '../utils/fileMention';

/**
 * The files of a workspace that fit `query`, best first (`coder_find_files`; the backend follows
 * `.gitignore`). The last answer stays on screen while the next keystroke's loads.
 */
export const fileMentionQuery = (workspaceRoot: string, query: string) => ({
  queryKey: queryKeys.coder.files(workspaceRoot, query),
  queryFn: () =>
    invokeClient.post<string[]>('coder_find_files', {
      workspaceRoot,
      query,
      limit: MENTION_LIMIT,
    }),
  staleTime: 5_000,
  placeholderData: keepPreviousData,
  // By default a component hears only of fields it has already read; the menu reads `data` first.
  notifyOnChangeProps: 'all' as const,
});
