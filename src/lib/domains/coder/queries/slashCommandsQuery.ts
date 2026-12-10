import { invokeClient } from '$lib/utils/invokeClient';
import { queryKeys } from '$lib/domains/shared/query/keys';
import { toSlashEntries } from '../utils/slashCommand';

/**
 * The custom commands and skills Claude Code can run in a workspace (`coder_list_slash_commands`):
 * the folder's own and the user's. A short stale time, so a command file just written shows up.
 */
export const slashCommandsQuery = (workspaceRoot: string) => ({
  queryKey: queryKeys.coder.slashCommands(workspaceRoot),
  queryFn: async () =>
    toSlashEntries(
      await invokeClient.post<unknown>('coder_list_slash_commands', { workspaceRoot })
    ),
  staleTime: 5_000,
  // By default a component hears only of fields it has already read; the menu reads `data` first.
  notifyOnChangeProps: 'all' as const,
});
