import { createQuery } from '@tanstack/svelte-query';
import { queryKeys } from '$lib/domains/shared/query/keys';
import { threadApi } from '$lib/domains/threads/api/threadApi';
import { threadStore } from '$lib/domains/threads/state/threadStore.svelte';
import { agentBackendsQuery } from '$lib/domains/agents/queries/agentsQueries.js';
import { isMobileShell } from '$lib/domains/mobile/shell';
import { mobileConnection } from '$lib/domains/mobile/connection.svelte';
import { canOpenOverview, isHiddenBackend, providerOptionsFor } from '$lib/config/agents-tabs';
import { isListed, summaryToRow, workingIds } from '../utils/threadRows.js';
import { errorText } from './coderSession.svelte.js';

/**
 * Every thread the hub holds, whatever its provider, as sidebar rows. Both panels read this one
 * list, so the sidebar is the same wherever you are. Construct it in a component's script (it
 * creates queries).
 */
export class UnifiedThreads {
  private list = createQuery(() => ({
    queryKey: queryKeys.threads.list,
    queryFn: () => threadApi.list(),
    // The store only follows the threads it has subscribed; the poll covers the rest.
    refetchInterval: 5000,
  }));
  private backends = createQuery(agentBackendsQuery);

  /** The open thread, whose status the live view knows before the next poll does. */
  private openId: () => string | null;

  constructor(openId: () => string | null = () => null) {
    this.openId = openId;
  }

  readonly backendList = $derived(this.backends.data ?? []);

  readonly rows = $derived.by(() => {
    const open = this.openId();
    const live = open ? threadStore.view(open)?.status : undefined;
    return (this.list.data ?? [])
      .filter(isListed)
      .map((s) =>
        summaryToRow(live && s.id === open ? { ...s, status: live } : s, this.backendList)
      );
  });

  /** Rows running or waiting on a human: the sidebar's Working section. */
  readonly working = $derived(workingIds(this.rows));

  readonly loading = $derived(this.list.isPending);

  /** Why the list could not be read (the rows are then the last ones read, or none). */
  readonly error = $derived(this.list.isError ? errorText(this.list.error) : null);

  readonly retry = () => void this.list.refetch();

  /** The caps of the paired device, or null on the desktop (everything). */
  private get caps(): string[] | null {
    return isMobileShell ? (mobileConnection.status?.caps ?? []) : null;
  }

  /** The providers a new thread can start on here. */
  readonly providers = $derived(providerOptionsFor(this.backendList, this.caps));

  readonly overview = $derived(
    canOpenOverview(this.backendList.filter((b) => !isHiddenBackend(b.id)).length, this.caps)
  );
}
