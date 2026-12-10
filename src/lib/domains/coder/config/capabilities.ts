import { invokeClient } from '$lib/utils/invokeClient';
import { queryKeys } from '$lib/domains/shared/query/keys';
import type { ProviderCapabilities } from '$lib/domains/agents/generated';

/** Until the hub says what a provider offers, the shared UI shows no optional control. */
export const NO_CAPABILITIES: ProviderCapabilities = {
  agent_modes: false,
  permission_modes: [],
  model_switch: false,
  efforts: [],
  queue: false,
  steer: false,
  attachments: false,
  context_usage: false,
  cost: false,
  agent_changes: false,
  edit_rerun: false,
  retry: false,
  sub_agents: false,
  timeline: false,
  end_run: false,
  remember_rule: false,
};

/** What a provider (`portal` or an agent backend id) offers. Fixed for the life of the hub. */
export const capabilitiesQuery = (provider: string) => ({
  queryKey: queryKeys.coder.capabilities(provider),
  queryFn: () => invokeClient.post<ProviderCapabilities>('coder_capabilities', { provider }),
  staleTime: Infinity,
  gcTime: Infinity,
  // By default a component hears only of fields it has already read; one that reads `data` later
  // than `error` (a branch that renders late) would miss the first answer for good.
  notifyOnChangeProps: 'all' as const,
});
