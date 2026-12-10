<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import Select from '$lib/components/ui/select.svelte';
  import ProviderLogo from '$lib/components/ui/provider-logo.svelte';
  import Plus from '~icons/fa6-solid/plus';
  import Search from '~icons/fa6-solid/magnifying-glass';
  import X from '~icons/fa6-solid/xmark';
  import LayoutGrid from '~icons/fa6-solid/table-cells-large';
  import SlidersHorizontal from '~icons/fa6-solid/sliders';
  import { formatCount } from '$lib/domains/shared/utils';
  import AISessionSidebar from '$lib/domains/ai/components/shared/AISessionSidebar.svelte';
  import ProjectWorkspaceList from './ProjectWorkspaceList.svelte';
  import CoderSidebarFooter from './CoderSidebarFooter.svelte';
  import { coderUi as defaultUi, type CoderUiState } from '../state/coderUi.svelte.js';
  import { shortcutBus } from '../state/shortcutBus.svelte.js';
  import { withShortcut } from '../utils/coderShortcuts.js';
  import { engineOptions } from '../utils/threadRows.js';
  import {
    DEFAULT_SESSION_FILTERS,
    SORT_OPTIONS,
    STATUS_OPTIONS,
    extractProviderOptions,
    filterAndSortSessions,
    hasActiveFilters,
    type SessionListFilters,
    type SessionSortKey,
    type SessionStatusFilter,
  } from '../utils/sessionList.js';
  import type { SessionCardBadge } from '$lib/domains/ai/components/shared/AISessionCard.svelte';
  import type { CoderThread } from '../types.js';

  interface Props {
    threads: CoderThread[];
    onThreadClick?: (thread: CoderThread) => void;
    onCreateNew?: () => void;
    onDeleteThread?: (thread: CoderThread) => void;
    onDeleteThreads?: (threads: CoderThread[], label: string, kept: number) => void;
    onProjectSelect?: (path: string, projectId?: string) => void;
    selectedThreadId?: string | null;
    runningThreadIds?: Set<string>;
    queuedCountFor?: (threadId: string) => number;
    subAgentSummaryFor?: (threadId: string) => { running: number; total: number };
    loading?: boolean;
    /** Why the list could not be read: said on screen, so it doesn't pass for an empty list. */
    error?: string | null;
    onRetry?: () => void;
    showRules?: boolean;
    onToggleRules?: () => void;
    title?: string;
    /** The saved-rules footer; off for providers without remember-rule. */
    showRulesFooter?: boolean;
    /** The provider filter; off for providers with a single backend. */
    allowProviderFilter?: boolean;
    /** Provider-specific badges per session, e.g. "Needs approval". */
    badgeFor?: (threadId: string) => SessionCardBadge[];
    /** Workspace selection state; a provider with its own list passes its own instance. */
    ui?: CoderUiState;
    onLaunchWorkspace?: ((thread: CoderThread) => void) | null;
    /** Pull the running and waiting threads (`runningThreadIds`) into a Working section on top. */
    pinWorking?: boolean;
    /** Footer link to the cross-agent Overview page. */
    showOverview?: boolean;
  }

  let {
    threads,
    onThreadClick,
    onCreateNew,
    onDeleteThread,
    onDeleteThreads,
    onProjectSelect,
    selectedThreadId = null,
    runningThreadIds = new Set<string>(),
    queuedCountFor,
    subAgentSummaryFor,
    loading = false,
    error = null,
    onRetry,
    showRules = false,
    onToggleRules,
    title = 'Sessions',
    showRulesFooter = true,
    allowProviderFilter = true,
    badgeFor,
    ui: coderUi = defaultUi,
    onLaunchWorkspace,
    pinWorking = false,
    showOverview = false,
  }: Props = $props();

  let searchValue = $state('');
  /** Filters stay folded away until asked for — the list is the point. */
  let filtersOpen = $state(false);
  let statusFilter = $state<SessionStatusFilter>(DEFAULT_SESSION_FILTERS.status);
  let sortFilter = $state<SessionSortKey>(DEFAULT_SESSION_FILTERS.sort);
  let providerFilter = $state(DEFAULT_SESSION_FILTERS.provider);
  let engineFilter = $state(DEFAULT_SESSION_FILTERS.engine);

  const listFilters = $derived<SessionListFilters>({
    search: searchValue,
    project: DEFAULT_SESSION_FILTERS.project,
    projectId: DEFAULT_SESSION_FILTERS.projectId,
    status: statusFilter,
    provider: providerFilter,
    engine: engineFilter,
    sort: sortFilter,
  });

  const displayThreads = $derived.by(() => {
    const byId = new Map<string, CoderThread>();
    for (const t of threads) {
      byId.set(t.id, t);
    }

    for (const id of runningThreadIds) {
      if (byId.has(id)) continue;
      byId.set(id, {
        id,
        title: 'Running session',
        workspace_root: coderUi.activeProjectPath ?? '',
        project_id: coderUi.activeProjectId ? Number.parseInt(coderUi.activeProjectId, 10) : null,
        model: null,
        thread_kind: 'session',
        messages: [],
        created_at: '',
        updated_at: new Date().toISOString(),
      });
    }

    return [...byId.values()];
  });

  const providerOptions = $derived([
    { value: 'all', label: 'All models' },
    ...extractProviderOptions(displayThreads),
  ]);

  const showProviderFilter = $derived(allowProviderFilter && providerOptions.length > 2);

  // The engine chips stand in for the old engine tabs: one tap narrows the list to a provider.
  const engines = $derived(engineOptions(displayThreads));
  const byId = $derived(new Map(displayThreads.map((t) => [t.id, t])));
  const cardBadges = (id: string): SessionCardBadge[] => {
    const t = byId.get(id);
    const out: SessionCardBadge[] = [];
    if (engines.length > 1 && t?.provider_label)
      out.push({ label: t.provider_label, variant: 'outline', logo: t.provider });
    if (t?.status === 'waiting') out.push({ label: 'Waiting for you', variant: 'destructive' });
    return [...out, ...(badgeFor?.(id) ?? [])];
  };

  // The count spans every workspace group below, and collapsed groups hide their rows,
  // so say how many workspaces it covers rather than letting it contradict what is on screen.
  const filteredSessions = $derived(
    filterAndSortSessions(displayThreads, listFilters, runningThreadIds, queuedCountFor)
  );
  const filteredCount = $derived(filteredSessions.length);
  const workspaceCount = $derived(
    new Set(filteredSessions.map((t) => t.workspace_root ?? '')).size
  );

  const filtersActive = $derived(hasActiveFilters(listFilters) || coderUi.showAllWorkspaces);

  const showLoadingSkeleton = $derived(loading && displayThreads.length === 0);

  function clearFilters() {
    searchValue = '';
    statusFilter = DEFAULT_SESSION_FILTERS.status;
    sortFilter = DEFAULT_SESSION_FILTERS.sort;
    providerFilter = DEFAULT_SESSION_FILTERS.provider;
    engineFilter = DEFAULT_SESSION_FILTERS.engine;
    coderUi.showAllWorkspaces = false;
  }
</script>

{#snippet footer()}
  <CoderSidebarFooter {showRules} {onToggleRules} showSettings={showRulesFooter} {showOverview} />
{/snippet}

<AISessionSidebar
  {title}
  footer={showRulesFooter || showOverview ? footer : undefined}
  searchPlaceholder="Search sessions..."
  bind:searchValue
  {showLoadingSkeleton}
  internalScroll={false}
>
  {#snippet toolbar()}
    {#if shortcutBus.has('palette')}
      <Button
        onclick={() => shortcutBus.request('palette')}
        size="icon"
        variant="ghost"
        class="h-7 w-7 shrink-0"
        title={withShortcut('Go to a thread', 'palette')}
        aria-label="Go to a thread"
      >
        <Search class="h-4 w-4" />
      </Button>
    {/if}
    <Button
      onclick={() => (filtersOpen = !filtersOpen)}
      size="icon"
      variant={filtersOpen || filtersActive ? 'secondary' : 'ghost'}
      class="h-7 w-7 shrink-0"
      title="Filters"
    >
      <SlidersHorizontal class="h-4 w-4" />
    </Button>
    <Button
      onclick={onCreateNew}
      size="icon"
      variant="ghost"
      class="h-7 w-7 shrink-0"
      title={withShortcut('New session', 'newThread')}
      aria-label="New session"
    >
      <Plus class="h-4 w-4" />
    </Button>
  {/snippet}

  {#snippet filters()}
    {#if engines.length > 1}
      <div class="flex flex-wrap gap-1" role="group" aria-label="Provider">
        <Button
          size="sm"
          variant={engineFilter === 'all' ? 'secondary' : 'ghost'}
          class="h-6 rounded-full px-2.5 text-xs"
          aria-pressed={engineFilter === 'all'}
          onclick={() => (engineFilter = 'all')}
        >
          All
        </Button>
        {#each engines as e (e.value)}
          <Button
            size="sm"
            variant={engineFilter === e.value ? 'secondary' : 'ghost'}
            class="h-6 gap-1.5 rounded-full px-2.5 text-xs"
            aria-pressed={engineFilter === e.value}
            onclick={() => (engineFilter = e.value)}
          >
            <ProviderLogo id={e.value} class="size-3" />
            {e.label}
            <span class="text-muted-foreground">{e.count}</span>
          </Button>
        {/each}
      </div>
    {/if}
    {#if filtersOpen}
      <div class="grid grid-cols-2 gap-2">
        <Select
          options={[...STATUS_OPTIONS]}
          value={statusFilter}
          onSelect={(v) => (statusFilter = v as SessionStatusFilter)}
          placeholder="All statuses"
          class="h-8 text-xs"
        />
        <Select
          options={[...SORT_OPTIONS]}
          value={sortFilter}
          onSelect={(v) => (sortFilter = v as SessionSortKey)}
          placeholder="Sort by"
          class="h-8 text-xs"
        />
      </div>

      {#if showProviderFilter}
        <Select
          options={providerOptions}
          value={providerFilter}
          onSelect={(v) => (providerFilter = v)}
          placeholder="All models"
          class="h-8 text-xs"
        />
      {/if}
    {/if}
  {/snippet}

  {#snippet meta()}
    <div class="flex items-center justify-between gap-2">
      <p class="min-w-0 text-xs text-muted-foreground">
        {#if showLoadingSkeleton}
          Loading sessions…
        {:else if error && displayThreads.length === 0}
          Sessions unavailable
        {:else}
          {formatCount(filteredCount, 'session')}{workspaceCount > 1
            ? ` in ${workspaceCount} workspaces`
            : ''}
        {/if}
      </p>
      <div class="flex shrink-0 items-center gap-1">
        <Button
          variant={coderUi.showAllWorkspaces ? 'secondary' : 'ghost'}
          size="sm"
          class="h-7 gap-1 px-2 text-xs"
          title={coderUi.showAllWorkspaces ? 'Show active workspace only' : 'Show all workspaces'}
          onclick={() => (coderUi.showAllWorkspaces = !coderUi.showAllWorkspaces)}
        >
          <LayoutGrid class="h-3 w-3" />
          All
        </Button>
        {#if filtersActive}
          <Button
            variant="ghost"
            size="sm"
            class="h-7 gap-1 px-2 text-xs text-muted-foreground"
            onclick={clearFilters}
            title="Clear filters"
          >
            <X class="h-3 w-3" />
          </Button>
        {/if}
      </div>
    </div>
  {/snippet}

  {#if error}
    <div
      role="alert"
      class="mx-2 mb-2 flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive"
    >
      <span class="min-w-0 flex-1 wrap-anywhere">Couldn't load sessions: {error}</span>
      {#if onRetry}
        <Button size="sm" variant="outline" class="h-6 px-2 text-xs" onclick={onRetry}>Retry</Button
        >
      {/if}
    </div>
  {/if}
  {#if !error || displayThreads.length > 0}
    <ProjectWorkspaceList
      threads={displayThreads}
      filters={listFilters}
      {selectedThreadId}
      {runningThreadIds}
      {loading}
      {onThreadClick}
      {onDeleteThread}
      {onDeleteThreads}
      {onProjectSelect}
      {queuedCountFor}
      {subAgentSummaryFor}
      badgeFor={cardBadges}
      ui={coderUi}
      {onLaunchWorkspace}
      {pinWorking}
    />
  {/if}
</AISessionSidebar>
