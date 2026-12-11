import { queryKeys } from '$lib/domains/shared/query/keys';
import type { AgentFeedPage } from '../generated';
import { agentsApi } from '../api/agentsApi.js';

/** Detected agent backends (Claude Code today) and their reported models. */
export const agentBackendsQuery = () => ({
  queryKey: queryKeys.agents.backends,
  queryFn: () => agentsApi.listBackends(),
});

/**
 * Each agent CLI's install, version and sign-in. It starts a process per CLI, so it is kept for
 * half a minute; the settings page refetches it on focus (the user may just have installed or
 * signed in) and on its Refresh button.
 */
export const agentBackendStatusQuery = () => ({
  queryKey: queryKeys.agents.backendStatus,
  queryFn: () => agentsApi.backendStatus(),
  staleTime: 30_000,
});

/** The model ids the user added to each provider (Settings › AI › Agent CLIs). */
export const agentCustomModelsQuery = () => ({
  queryKey: queryKeys.agents.customModels,
  queryFn: () => agentsApi.customModels(),
});

/** The agents the user registered by command (Settings › AI › Agent CLIs). */
export const agentAcpAgentsQuery = () => ({
  queryKey: queryKeys.agents.acpAgents,
  queryFn: () => agentsApi.acpAgents(),
});

/** Persisted sessions, most recent first — historical, so no polling. */
export const agentSessionsQuery = () => ({
  queryKey: queryKeys.agents.sessions,
  queryFn: () => agentsApi.listSessions(),
});

export const EVENTS_PAGE = 30;

/** `''` = all backends. Filtered in SQL before paging, so pages are never empty by filtering. */
export const agentEventsQuery = (backendId = '', refetchInterval: number | false = false) => ({
  queryKey: queryKeys.agents.feed(backendId),
  queryFn: ({ pageParam }: { pageParam: number | undefined }) =>
    agentsApi.listEvents({
      beforeSeq: pageParam,
      limit: EVENTS_PAGE,
      backendId: backendId || undefined,
    }),
  initialPageParam: undefined as number | undefined,
  // Rust reports the raw-row cursor (unparseable rows still count toward a full page).
  getNextPageParam: (page: AgentFeedPage) => page.next_cursor ?? undefined,
  refetchInterval,
});

/** `''` = all backends. Historical aggregates, so no polling. */
export const agentAnalyticsQuery = (backendId = '') => ({
  queryKey: queryKeys.agents.analytics(backendId),
  queryFn: () => agentsApi.analytics(backendId || undefined),
});

/** One session's full transcript + event log. */
export const agentSessionQuery = (sessionId: string) => ({
  queryKey: queryKeys.agents.session(sessionId),
  queryFn: () => agentsApi.getSession(sessionId),
});
