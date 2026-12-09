import { PORTAL_PROVIDER, sessionPath } from '$lib/config/agents-tabs';
import { agentsApi } from '$lib/domains/agents/api/agentsApi.js';
import { openAgentsSession } from '$lib/domains/agents/utils/launch.js';
import { queryClient } from '$lib/domains/shared/query/queryClient';
import { queryKeys } from '$lib/domains/shared/query/keys';
import { confirmAction } from '$lib/utils/confirm';
import { toast } from '$lib/utils/toast';
import { coderSession, errorText } from '../state/coderSession.svelte.js';
import { deleteHistoryMessage } from '../utils/threadMenu.js';
import { openCoderSession } from '../utils/launch.js';
import type { ModelChoice } from '../utils/modelChoices.js';
import { saveChatCatalogPrefs } from '$lib/domains/ai/utils/chatCatalogPrefs.js';
import type { CoderThread } from '../types.js';

/** A row without a provider is Portal's own (the legacy lists carried none). */
export const providerOf = (t: CoderThread): string => t.provider ?? PORTAL_PROVIDER;

export const isPortalRow = (t: CoderThread): boolean => providerOf(t) === PORTAL_PROVIDER;

/** The link that opens a row, whichever provider runs it. */
export const rowPath = (t: CoderThread): string => sessionPath(providerOf(t), t.id);

interface DeleteOptions {
  message: string;
  title: string;
  success: string;
  /** Agent rows that really went; Portal's own are reset by `coderSession` itself. */
  onAgentRowsDeleted?: (ids: string[]) => void;
}

/**
 * Delete rows of any provider after one confirm. One refusal (a backend will not delete a live
 * run) must not stop the rest; what failed is said in one toast.
 */
async function deleteRows(rows: CoderThread[], opts: DeleteOptions): Promise<void> {
  const ok = await confirmAction(opts.message, opts.title, {
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!ok) return;

  const failed: string[] = [];
  const portal = rows.filter(isPortalRow);
  if (portal.length) {
    try {
      await coderSession.removeThreads(portal);
    } catch (e) {
      failed.push(errorText(e));
    }
  }

  const gone: string[] = [];
  for (const t of rows.filter((r) => !isPortalRow(r))) {
    try {
      await agentsApi.deleteSession(t.id);
      gone.push(t.id);
    } catch (e) {
      failed.push(errorText(e));
    }
  }
  if (gone.length) opts.onAgentRowsDeleted?.(gone);

  void queryClient.invalidateQueries({ queryKey: queryKeys.threads.list });
  void queryClient.invalidateQueries({ queryKey: queryKeys.agents.sessions });
  if (failed.length) {
    toast.error(
      `Deleted ${rows.length - failed.length} of ${rows.length}; ${failed.length} failed: ${failed[0]}`
    );
  } else {
    toast.success(opts.success);
  }
}

export function deleteThreadRow(
  t: CoderThread,
  onAgentRowsDeleted?: (ids: string[]) => void
): Promise<void> {
  return deleteRows([t], {
    message: `Delete "${t.title || 'this session'}" and its transcript? This can't be undone.`,
    title: 'Delete session',
    success: 'Session deleted',
    onAgentRowsDeleted,
  });
}

/** A workspace's whole history, whatever providers ran it. */
export function deleteThreadHistory(
  rows: CoderThread[],
  label: string,
  kept: number,
  onAgentRowsDeleted?: (ids: string[]) => void
): Promise<void> {
  return deleteRows(rows, {
    message: deleteHistoryMessage(rows.length, label, kept),
    title: 'Delete chat history',
    success: 'Chat history deleted',
    onAgentRowsDeleted,
  });
}

/**
 * Portal's engine and model for its next thread, kept as the default the way the topbar selector
 * keeps it. An open thread keeps its engine (`handleBackendProviderChange` says so), so it must not
 * be handed a model of another one.
 */
export function applyPortalChoice(c: Pick<ModelChoice, 'llmProvider' | 'model'>): void {
  const engine = coderSession.thread?.llm_provider;
  const otherEngine = !!engine && !!c.llmProvider && engine !== c.llmProvider;
  if (c.llmProvider && c.llmProvider !== coderSession.selectedBackendProvider) {
    void coderSession.handleBackendProviderChange(c.llmProvider);
  }
  if (c.model && !otherEngine) void coderSession.handleModelChange(c.model);
  if (c.llmProvider && c.model)
    saveChatCatalogPrefs({ backendProvider: c.llmProvider, model: c.model });
}

export interface ProviderSeed {
  cwd?: string;
  prompt?: string;
  /** The model picked with the provider; null or absent = that provider's default. */
  model?: string | null;
  llmProvider?: string | null;
}

/**
 * Start a new thread on another provider with what is already typed: the target launcher opens
 * with the folder, prompt and model filled in (not sent), so the first send fixes the provider.
 */
export function startOnProvider(provider: string, seed: ProviderSeed): void {
  const cwd = seed.cwd?.trim() || undefined;
  const prompt = seed.prompt?.trim() || undefined;
  if (provider === PORTAL_PROVIDER) {
    // First: it lets go of the open thread, whose own model the choice would otherwise rewrite.
    openCoderSession({ workspaceRoot: cwd, prompt });
    applyPortalChoice({ llmProvider: seed.llmProvider ?? null, model: seed.model ?? null });
  } else {
    openAgentsSession({ cwd: cwd ?? '', prompt, model: seed.model ?? undefined }, provider);
  }
}
