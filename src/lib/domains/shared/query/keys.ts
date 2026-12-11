export const queryKeys = {
  dashboard: {
    overview: ['dashboard', 'overview'] as const,
  },
  projects: {
    all: ['projects'] as const,
    detail: (id: number | string) => ['projects', id] as const,
    modules: ['project-modules'] as const,
    /** Under `projects` so any project write refetches it. */
    unavailable: ['projects', 'unavailable'] as const,
    env: (id: number) => ['projects', id, 'env'] as const,
    /** Settings > Vault: env files vs. their vault copies, across all projects. */
    envBackup: ['projects', 'env-backup'] as const,
    moves: ['projects', 'moves'] as const,
  },
  driveSync: {
    all: ['drive-sync'] as const,
    drives: ['drive-sync', 'drives'] as const,
    status: (drive: string, id: number) => ['drive-sync', 'status', drive, id] as const,
  },
  actions: {
    workflowRun: (runId: string) => ['actions', 'workflow-run', runId] as const,
    recentRuns: ['actions', 'recent-runs'] as const,
  },
  github: {
    status: ['github', 'status'] as const,
    repositories: (search: string) => ['github', 'repositories', search] as const,
    linkedRepos: ['github', 'linked-repos'] as const,
    repository: (owner: string, repo: string) => ['github', 'repository', owner, repo] as const,
    issues: (scope: string) => ['github', 'issues', scope] as const,
    workflowRuns: (owner: string, repo: string, scope: string) =>
      ['github', 'workflow-runs', owner, repo, scope] as const,
    workflowRun: (owner: string, repo: string, runId: number) =>
      ['github', 'workflow-run', owner, repo, runId] as const,
    workflowJobLogs: (owner: string, repo: string, jobId: number) =>
      ['github', 'workflow-job-logs', owner, repo, jobId] as const,
    projectLink: (projectId: number | string) => ['github', 'project-link', projectId] as const,
  },
  ai: {
    logs: (filters: object) => ['ai', 'logs', filters] as const,
    platformStatus: ['ai', 'platform', 'status'] as const,
    /** Agent Platform's live model catalog (every engine), for the coder's model picker. */
    catalogLive: ['ai', 'catalog', 'live'] as const,
  },
  tasks: {
    all: ['tasks'] as const,
    detail: (id: string) => ['tasks', id] as const,
  },
  credentials: {
    status: ['credentials', 'vault-status'] as const,
    lockPolicy: ['credentials', 'vault-lock-policy'] as const,
  },
  cloud: {
    resources: (type: string, namespace: string) => ['cloud', type, namespace] as const,
  },
  sdk: {
    configs: ['sdk', 'configs'] as const,
    managers: ['sdk', 'managers'] as const,
    versions: (name: string) => ['sdk', name, 'versions'] as const,
  },
  agents: {
    backends: ['agents', 'backends'] as const,
    backendStatus: ['agents', 'backend-status'] as const,
    customModels: ['agents', 'custom-models'] as const,
    acpAgents: ['agents', 'acp-agents'] as const,
    sessions: ['agents', 'sessions'] as const,
    session: (id: string) => ['agents', 'sessions', id] as const,
    events: ['agents', 'events'] as const,
    feed: (backendId: string) => ['agents', 'events', backendId] as const,
    analytics: (backendId: string) => ['agents', 'analytics', backendId] as const,
  },
  coder: {
    capabilities: (provider: string) => ['coder', 'capabilities', provider] as const,
    /** Git changes, by what they are compared with. */
    changes: (...of: (string | number | null)[]) => ['coder', 'changes', ...of] as const,
    /** Branch and changed-line counts of a workspace, for the session sidebar. */
    gitStats: (workspaceRoot: string) => ['coder', 'git-stats', workspaceRoot] as const,
    /** Files of a workspace that fit what was typed after an `@`. */
    files: (workspaceRoot: string, query: string) =>
      ['coder', 'files', workspaceRoot, query] as const,
    /** Claude's custom commands and skills for a workspace, listed after a `/`. */
    slashCommands: (workspaceRoot: string) => ['coder', 'slash-commands', workspaceRoot] as const,
  },
  threads: {
    list: ['threads', 'list'] as const,
  },
  fanout: {
    /** Comparisons with a copy still to decide on. */
    list: ['fanout', 'list'] as const,
    /** Prefix of every `group` key (invalidate after a keep or discard). */
    groups: ['fanout', 'group'] as const,
    group: (id: string) => ['fanout', 'group', id] as const,
    /** What the launcher knows about a folder: a repository with a commit, and what is uncommitted. */
    repo: (repoRoot: string) => ['fanout', 'repo', repoRoot] as const,
  },
  sync: {
    all: ['sync'] as const,
    config: ['sync', 'config'] as const,
    status: ['sync', 'status'] as const,
    versions: ['sync', 'versions'] as const,
    unresolved: ['sync', 'unresolved'] as const,
  },
  database: {
    sources: ['database', 'sources'] as const,
    tables: (sourceId: string) => ['database', sourceId, 'tables'] as const,
    columns: (sourceId: string, table: string) => ['database', sourceId, table, 'columns'] as const,
    rows: (sourceId: string, table: string, page: number) =>
      ['database', sourceId, table, 'rows', page] as const,
    mongoDatabases: (sourceId: string) => ['database', sourceId, 'mongo', 'dbs'] as const,
    mongoCollections: (sourceId: string, db: string) =>
      ['database', sourceId, 'mongo', db, 'collections'] as const,
    // Prefix of every mongoDocs key for one collection (invalidate after a write).
    mongoCollection: (sourceId: string, db: string, coll: string) =>
      ['database', sourceId, 'mongo', db, coll] as const,
    // `filter` is the applied filter text; `page` the 0-based page.
    mongoDocs: (sourceId: string, db: string, coll: string, filter: string, page: number) =>
      ['database', sourceId, 'mongo', db, coll, 'docs', filter, page] as const,
    redisDatabases: (sourceId: string) => ['database', sourceId, 'redis', 'dbs'] as const,
    // Prefix of redisKeys / redisValue for one logical db (invalidate after a write).
    redisDb: (sourceId: string, db: number) => ['database', sourceId, 'redis', 'db', db] as const,
    redisKeys: (sourceId: string, db: number, pattern: string) =>
      ['database', sourceId, 'redis', 'db', db, 'keys', pattern] as const,
    redisValue: (sourceId: string, db: number, key: string) =>
      ['database', sourceId, 'redis', 'db', db, 'value', key] as const,
  },
  devices: {
    all: ['devices'] as const,
    capabilities: ['devices', 'capabilities'] as const,
    lanEnabled: ['devices', 'lan-enabled'] as const,
    connectivity: ['devices', 'connectivity'] as const,
  },
  disk: {
    hostStats: ['disk', 'host-stats'] as const,
    usage: ['disk', 'usage'] as const,
    systemDetails: ['disk', 'system-details'] as const,
  },
};
