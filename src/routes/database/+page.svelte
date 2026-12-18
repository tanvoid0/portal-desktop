<script lang="ts">
  import { beforeNavigate, goto } from '$app/navigation';
  import { createMutation, createQuery, useQueryClient } from '@tanstack/svelte-query';
  import RotateCw from '~icons/fa6-solid/rotate-right';
  import PathPickerButton from '$lib/components/path-picker-button.svelte';
  import { Button } from '$lib/components/ui/button';
  import { Textarea } from '$lib/components/ui/textarea';
  import * as Tabs from '$lib/components/ui/tabs';
  import { PageHeader, PageLoading, PageError, PageEmpty } from '$lib/components/shell';
  import { backend, VAULT_LOCKED_MESSAGE } from '$lib/backend';
  import { toast } from '$lib/utils/toast';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import {
    describeTable,
    fetchRows,
    listSources,
    openSqlite,
    runQuery,
  } from '$lib/domains/database/api/databaseApi';
  import ResultGrid from '$lib/domains/database/components/ResultGrid.svelte';
  import MongoPane from '$lib/domains/database/components/MongoPane.svelte';
  import RedisPane from '$lib/domains/database/components/RedisPane.svelte';
  import { redisEditable } from '$lib/domains/database/utils/editScope';
  import { isFailedSourceQuery } from '$lib/domains/database/utils/sourceHints';
  import { isSqlEngine, querySource } from '$lib/domains/database/utils/querySource';
  import { confirmDiscardEdits } from '$lib/domains/database/utils/mongoPane';
  import SourceNode from '$lib/domains/database/components/SourceNode.svelte';

  const PAGE_SIZE = 100;
  const client = useQueryClient();

  // `db` is set only for MongoDB / Redis selections (`table` is then the collection, or `dbN`
  // with `db` = the logical db index for Redis).
  let sel = $state<{ sourceId: string; table: string; db?: string } | null>(null);
  let page = $state(0);
  let sql = $state('');
  let tab = $state('data');

  const sources = createQuery(() => ({
    queryKey: queryKeys.database.sources,
    queryFn: listSources,
  }));
  const columns = createQuery(() => ({
    queryKey: queryKeys.database.columns(sel?.sourceId ?? '', sel?.table ?? ''),
    queryFn: () => describeTable(sel!.sourceId, sel!.table),
    enabled: !!sel && !sel.db,
  }));
  const rows = createQuery(() => ({
    queryKey: queryKeys.database.rows(sel?.sourceId ?? '', sel?.table ?? '', page),
    queryFn: () => fetchRows(sel!.sourceId, sel!.table, PAGE_SIZE, page * PAGE_SIZE),
    enabled: !!sel && !sel.db,
  }));

  // Query tab runs against the selected source, else the first SQL one. SQL only: Mongo / Redis
  // sources never take it, and the tab says so rather than answering from another source (QA-247).
  const selectedSource = $derived(sources.data?.find((s) => s.id === sel?.sourceId));
  const queryTarget = $derived(querySource(sources.data ?? [], sel?.sourceId));
  const querySourceId = $derived(queryTarget.target?.id ?? '');
  const run = createMutation(() => ({
    // The source id is the variable so the result can be tied to the source that produced it.
    mutationFn: (sourceId: string) => runQuery(sourceId, sql),
    onError: (e: unknown) => toast.error('Query failed', String(e)),
  }));
  const openDb = createMutation(() => ({
    mutationFn: openSqlite,
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.database.sources }),
    onError: (e: unknown) => toast.error('Could not open database', String(e)),
  }));

  // A selection whose source vanished on rediscovery would spin "Loading rows..." forever.
  $effect(() => {
    if (sel && sources.data && !sources.data.some((s) => s.id === sel!.sourceId)) sel = null;
  });

  // The Mongo editor holds unsaved text (reported by MongoPane). Picking another collection or
  // database remounts the pane (`{#key}` below) and would drop it, so ask first (QA-253).
  // The Data tab stays mounted (hidden) while the Query tab is open, so a tab switch loses nothing.
  let editorDirty = $state(false);

  // Leaving the page (nav link, Back) would drop the draft too (QA-390). Cancel, ask, then go on.
  let leaving = false;
  beforeNavigate((nav) => {
    if (!editorDirty || leaving || !nav.to || nav.type === 'leave') return;
    nav.cancel();
    const to = nav.to.url;
    void confirmDiscardEdits().then((ok) => {
      if (!ok) return;
      leaving = true;
      void goto(to).finally(() => (leaving = false));
    });
  });

  async function select(sourceId: string, table: string, db?: string) {
    const same = sel?.sourceId === sourceId && sel.table === table && sel.db === db;
    if (editorDirty && !same && !(await confirmDiscardEdits())) return;
    sel = { sourceId, table, db };
    page = 0;
    tab = 'data';
  }

  // What the empty Data tab asks for: named after the sources there are, not always "a table" (QA-250).
  const pickPrompt = $derived.by(() => {
    const engines = (sources.data ?? []).map((s) => s.engine);
    const nouns: string[] = [];
    if (engines.some(isSqlEngine)) nouns.push('table', 'view');
    if (engines.includes('mongodb')) nouns.push('collection');
    if (engines.includes('redis')) nouns.push('Redis database');
    const last = nouns.pop();
    if (!last) return 'Select a source.';
    return `Select a ${nouns.length ? `${nouns.join(', ')} or ` : ''}${last}.`;
  });

  let picker = $state<ReturnType<typeof PathPickerButton> | null>(null);

  function pickedFile(path: string) {
    openDb.mutate(path);
  }

  // A source that failed keeps its error until Retry (no automatic retries, see SourceNode), and a
  // found source keeps its id from scan to scan: so Rescan also clears the errored per-source
  // queries, or a service that has since come up would still show the old failure. A locked vault
  // stays for its Unlock button: clearing it would open the unlock prompt again behind the owner.
  async function rescan() {
    await Promise.all([
      client.resetQueries({
        predicate: (q) =>
          isFailedSourceQuery(q.queryKey, q.state.status) &&
          !getErrorMessage(q.state.error).includes(VAULT_LOCKED_MESSAGE),
      }),
      sources.refetch(),
    ]);
  }
</script>

<svelte:head>
  <title>Database - Portal Desktop</title>
</svelte:head>

<!-- @container: the source list / pane split follows the room the page has, not the window's width,
     because the app's own sidebar already takes a share of it (QA-251). -->
<div class="@container space-y-6">
  <PageHeader
    title="Database Explorer"
    description="SQLite, Postgres, MySQL, MongoDB and Redis sources"
  >
    {#snippet actions()}
      <!-- Sources are listed once and kept for minutes: this is how a service or container started
           since, or a credential just saved, gets in. -->
      <Button variant="outline" size="sm" onclick={rescan} disabled={sources.isFetching}>
        <RotateCw class="size-3 {sources.isFetching ? 'animate-spin' : ''}" />
        Rescan sources
      </Button>
      <PathPickerButton
        bind:this={picker}
        file
        title="Open a .db file"
        variant="outline"
        size="sm"
        onPick={pickedFile}
        disabled={openDb.isPending}
      >
        Open .db file…
      </PathPickerButton>
    {/snippet}
  </PageHeader>

  <!-- Where the list comes from, and what to do when yours is not in it (QA-294). There is no
       "Add connection" form: a server is added by saving a Database credential in the vault. -->
  <div class="max-w-3xl space-y-1 text-sm text-muted-foreground">
    <p>
      Sources are found for you: database services running from the SDK Manager, running Docker
      containers (Postgres, MySQL, MongoDB, Redis) and Database credentials saved in the vault.
      SQLite files you open by hand with "Open .db file…".
    </p>
    <p>
      Not listed? Start the service or container and Rescan sources, or save a Database credential
      (engine, host, port, login)
      {#if backend.can('vault_status')}
        in the <a href="/credentials" class="underline underline-offset-2">vault</a>.
      {:else}
        in the vault (Portal's desktop window).
      {/if}
      It is listed as its own source.
    </p>
  </div>

  {#if sources.isPending}
    <PageLoading message="Loading sources..." />
  {:else if sources.isError}
    <PageError
      title="Failed to load sources"
      message={String(sources.error)}
      onRetry={() => sources.refetch()}
    />
  {:else if sources.data.length === 0}
    <PageEmpty
      title="No databases"
      description="Nothing was found. Open a SQLite file, start a database service or container and rescan, or save a Database credential in the vault."
      actionLabel="Open .db file…"
      onAction={() => picker?.pick()}
    />
  {:else}
    <div class="grid grid-cols-1 gap-4 @2xl:grid-cols-[clamp(16rem,22cqw,24rem)_minmax(0,1fr)]">
      <aside
        aria-label="Database sources"
        class="max-h-64 space-y-3 overflow-y-auto rounded-md border p-2 @2xl:max-h-[calc(100vh-14rem)]"
      >
        {#each sources.data as source (source.id)}
          <SourceNode
            {source}
            selected={sel?.sourceId === source.id ? sel.table : null}
            selectedDb={sel?.sourceId === source.id ? (sel.db ?? null) : null}
            onSelect={select}
          />
        {/each}
      </aside>

      <section class="min-w-0 space-y-3">
        <Tabs.Root bind:value={tab}>
          <Tabs.List>
            <Tabs.Trigger value="data">Data</Tabs.Trigger>
            <Tabs.Trigger value="query">Query</Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="data" class="space-y-3">
            {#if !sel}
              <p class="text-sm text-muted-foreground">
                {pickPrompt}
              </p>
            {:else if selectedSource?.engine === 'redis'}
              {#key `${sel.sourceId}/${sel.db}`}
                <RedisPane
                  sourceId={sel.sourceId}
                  db={Number(sel.db)}
                  editable={redisEditable(selectedSource, sel.db ?? '')}
                />
              {/key}
            {:else if sel.db}
              {#key `${sel.sourceId}/${sel.db}/${sel.table}`}
                <MongoPane
                  sourceId={sel.sourceId}
                  db={sel.db}
                  collection={sel.table}
                  scopes={selectedSource?.editableScopes}
                  onDirtyChange={(dirty) => (editorDirty = dirty)}
                />
              {/key}
            {:else if rows.isPending}
              <PageLoading message="Loading rows..." />
            {:else if rows.isError}
              <PageError message={String(rows.error)} onRetry={() => rows.refetch()} />
            {:else}
              <ResultGrid
                result={rows.data}
                columnInfo={columns.data}
                editable={selectedSource?.editable}
                sourceId={sel!.sourceId}
                table={sel!.table}
                onChanged={() => rows.refetch()}
              />
              <div class="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page === 0}
                  onclick={() => (page -= 1)}>Prev</Button
                >
                <span class="text-xs text-muted-foreground">Page {page + 1}</span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={rows.data.rows.length < PAGE_SIZE}
                  onclick={() => (page += 1)}>Next</Button
                >
              </div>
            {/if}
          </Tabs.Content>

          <Tabs.Content value="query" class="space-y-3">
            <p
              role="status"
              class="text-xs {queryTarget.declined || !queryTarget.target
                ? 'font-medium text-foreground'
                : 'text-muted-foreground'}"
            >
              {queryTarget.note}
            </p>
            <!-- Grows with a long query, up to a cap, then scrolls (field-sizing-content). -->
            <Textarea
              bind:value={sql}
              rows={6}
              class="max-h-[50vh] overflow-auto font-mono text-sm"
              placeholder="SELECT * FROM ..."
            />
            <Button
              size="sm"
              onclick={() => run.mutate(querySourceId)}
              disabled={run.isPending || !sql.trim() || !querySourceId}
            >
              Run
            </Button>
            <!-- A result belongs to the source that ran it: show it only while that is the target. -->
            {#if run.data && run.variables === querySourceId}
              <ResultGrid result={run.data} />
            {/if}
          </Tabs.Content>
        </Tabs.Root>
      </section>
    </div>
  {/if}
</div>
