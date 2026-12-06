export type SyncTab = 'repos' | 'env' | 'drive';

export interface SyncHeader {
  /** The header's one-line summary: what this tab does, not what another tab does. */
  description: string;
  /**
   * "Sync all" and what follows it (Apply all ready, Open all in Coder) back up env
   * files, then pull and push every repo. That is the Projects (git) tab's job; on
   * the Environments and External drive tabs it is a different operation.
   */
  gitActions: boolean;
}

const HEADERS: Record<SyncTab, SyncHeader> = {
  repos: {
    description: 'Back up env files, then pull and push every repo',
    gitActions: true,
  },
  env: {
    description: 'Back up and restore the env files of your projects',
    gitActions: false,
  },
  drive: {
    description: 'Mirror your projects to an external drive',
    gitActions: false,
  },
};

export function syncHeader(tab: SyncTab): SyncHeader {
  return HEADERS[tab];
}
