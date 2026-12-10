/** Where Coder threads live: one page for every provider (Portal engine and the agent backends). */
export const DEFAULT_AGENT_BACKEND = 'claude-code';

/** The provider id of Portal's own engine; every other id is an agent backend. */
export const PORTAL_PROVIDER = 'portal';

const CODER_PATH = '/ai/coder';

/** The cross-backend monitoring page, linked from the thread list. */
export const OVERVIEW_PATH = `${CODER_PATH}/overview`;

/** A new thread on a backend. The bare `/ai/coder` is Portal's own. */
export function agentTabPath(backendId: string = DEFAULT_AGENT_BACKEND): string {
  return `${CODER_PATH}?provider=${encodeURIComponent(backendId)}`;
}

/**
 * The one link to an existing thread, whatever its provider: `?id=` for Portal's own,
 * `?provider=&session=` for a backend's. The page keeps the URL in sync with the open thread.
 */
export function sessionPath(provider: string, threadId: string): string {
  const id = encodeURIComponent(threadId);
  return provider === PORTAL_PROVIDER
    ? `${CODER_PATH}?id=${id}`
    : `${agentTabPath(provider)}&session=${id}`;
}

/** The backend a `/ai/coder` URL asks for (new thread or an open one); null = Portal's own. */
export function providerFromParams(params: Pick<URLSearchParams, 'get'>): string | null {
  const provider = params.get('provider');
  return provider && provider !== PORTAL_PROVIDER ? provider : null;
}

/** The backend session open on this URL, if any; what the global approval stack skips. */
export function focusedAgentSession(url: {
  pathname: string;
  searchParams: Pick<URLSearchParams, 'get'>;
}): string | null {
  return url.pathname === CODER_PATH ? url.searchParams.get('session') : null;
}

/**
 * Backends kept out of every picker and filter for now (Codex is not in use). Only the choosing
 * is hidden: the adapter stays, and a thread that already exists keeps its name and its link.
 */
const HIDDEN_BACKENDS: readonly string[] = ['codex'];

export function isHiddenBackend(id: string): boolean {
  return HIDDEN_BACKENDS.includes(id);
}

export interface ProviderOption {
  id: string;
  label: string;
}

/** What the user calls that provider: its engine is the Agent Platform (it has its own mark). */
export const PORTAL_PROVIDER_LABEL = 'Agent Platform';

export const PORTAL_PROVIDER_OPTION: ProviderOption = {
  id: PORTAL_PROVIDER,
  label: PORTAL_PROVIDER_LABEL,
};

/**
 * The providers a new thread can start on. `caps` null = desktop (everything); otherwise the
 * mobile shell: Portal needs cap `coder`; a backend needs `agents` and `coder` (its transcript is
 * a thread read).
 */
export function providerOptionsFor(
  backends: ReadonlyArray<{ id: string; display_name: string }>,
  caps: readonly string[] | null
): ProviderOption[] {
  const options: ProviderOption[] = [];
  if (!caps || caps.includes('coder')) options.push(PORTAL_PROVIDER_OPTION);
  if (!caps || (caps.includes('agents') && caps.includes('coder'))) {
    for (const b of backends) {
      if (!isHiddenBackend(b.id)) options.push({ id: b.id, label: b.display_name });
    }
  }
  return options;
}

/** The Overview page needs a backend plus `agents.history` (its session list is gated on it). */
export function canOpenOverview(backendCount: number, caps: readonly string[] | null): boolean {
  return backendCount > 0 && (!caps || caps.includes('agents.history'));
}
