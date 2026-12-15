<script lang="ts">
  import { createMutation, createQuery, useQueryClient } from '@tanstack/svelte-query';
  import Database from '~icons/fa6-solid/database';
  import Table2 from '~icons/fa6-solid/table';
  import Eye from '~icons/fa6-solid/eye';
  import ChevronRight from '~icons/fa6-solid/chevron-right';
  import KeyRound from '~icons/fa6-solid/key';
  import RotateCw from '~icons/fa6-solid/rotate-right';
  import Spinner from '~icons/fa6-solid/spinner';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { Switch } from '$lib/components/ui/switch';
  import TechIcon from '$lib/components/ui/tech-icon.svelte';
  import { backend, VAULT_LOCKED_MESSAGE } from '$lib/backend';
  import { toast } from '$lib/utils/toast';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { vaultGate } from '$lib/domains/credentials/state/vault.svelte';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import {
    listTables,
    mongoListCollections,
    mongoListDatabases,
    redisListDatabases,
    setEditable,
  } from '../api/databaseApi';
  import { ENGINES } from '../utils/engines';
  import { isSqlEngine } from '../utils/querySource';
  import { PORTAL_SOURCE_ID, wantsVaultCredential } from '../utils/sourceHints';
  import { listView, tableList } from '../utils/tableList';
  import type { DbSource } from '../generated';

  interface Props {
    source: DbSource;
    selected?: string | null;
    /** MongoDB only: the database `selected` (a collection) lives in. */
    selectedDb?: string | null;
    onSelect: (sourceId: string, table: string, db?: string) => void;
  }
  const uid = $props.id();
  let { source, selected = null, selectedDb = null, onSelect }: Props = $props();

  const engine = $derived(ENGINES[source.engine] ?? { label: source.engine, devicon: '' });

  const isMongo = $derived(source.engine === 'mongodb');
  const isRedis = $derived(source.engine === 'redis');
  const isSql = $derived(isSqlEngine(source.engine));
  const isPortalSelf = $derived(source.id === PORTAL_SOURCE_ID);
  // Mongo servers can have hundreds of collections: one database open at a time.
  let openDb = $state<string | null>(null);

  const client = useQueryClient();

  const isLocked = (error: unknown) => getErrorMessage(error).includes(VAULT_LOCKED_MESSAGE);

  /**
   * A cached failure is tried again on mount only when it was the locked vault and that is no
   * longer so (unlocked meanwhile, or a browser client, where nothing can prompt). Any other
   * failure stays until Retry: each attempt waits out a connect timeout.
   */
  function retryFailedOnMount(queryKey: readonly unknown[]): boolean {
    const failure = client.getQueryState(queryKey)?.error;
    if (!failure) return true;
    if (!isLocked(failure)) return false;
    return (
      !backend.can('vault_status') ||
      client.getQueryData<{ state?: string }>(queryKeys.credentials.status)?.state === 'unlocked'
    );
  }

  /**
   * A source that cannot be reached is shown as failed, with Retry (and Unlock when the vault is
   * what is locked), rather than tried again behind the owner's back: every attempt waits out a
   * connect timeout (about 8 s) or opens the vault prompt again, which is why a failing source sat
   * on "Loading..." for twice that and the unlock dialog came back after "Not now" (QA-252).
   */
  const connect = (queryKey: readonly unknown[]) => ({
    queryKey,
    retry: false,
    retryOnMount: retryFailedOnMount(queryKey),
    refetchOnWindowFocus: (q: { state: { status: string } }) => q.state.status !== 'error',
  });

  const tables = createQuery(() => ({
    ...connect(queryKeys.database.tables(source.id)),
    queryFn: () => listTables(source.id),
    enabled: isSql,
  }));
  const redisDbs = createQuery(() => ({
    ...connect(queryKeys.database.redisDatabases(source.id)),
    queryFn: () => redisListDatabases(source.id),
    enabled: isRedis,
  }));
  const dbs = createQuery(() => ({
    ...connect(queryKeys.database.mongoDatabases(source.id)),
    queryFn: () => mongoListDatabases(source.id),
    enabled: isMongo,
  }));
  const collections = createQuery(() => ({
    ...connect(queryKeys.database.mongoCollections(source.id, openDb ?? '')),
    queryFn: () => mongoListCollections(source.id, openDb!),
    enabled: isMongo && !!openDb,
  }));

  type Connect = { isPending: boolean; isError: boolean; isFetching: boolean; data: unknown };
  /** Nothing to show yet: the first attempt, or a Retry on a source that never connected. */
  const working = (q: Connect) =>
    q.isPending || (q.isError && q.isFetching && q.data === undefined);
  /** The connect failed and there is no list to fall back on. */
  const failedEmpty = (q: Connect) => q.isError && q.data === undefined;

  let toggled = $state<boolean>(); // the user's choice; unset follows the size default
  let filter = $state('');
  const allTables = $derived(tables.data ?? []);
  const { big, query, visible, expanded } = $derived(tableList(allTables, filter, toggled));

  function toggle() {
    toggled = !expanded;
    filter = ''; // collapsing a filtered list ends the filter too, or it would just reopen
  }

  // Mongo / Redis: the whole source folds away (QA-246), and the open Mongo database's
  // collections get the same filter a big SQL table list has.
  let sourceOpen = $state(true);
  let collFilter = $state('');
  const collView = $derived(listView(collections.data ?? [], (c) => c, collFilter));
  const listOpen = $derived(isSql ? expanded : sourceOpen);
  // `aria-controls` only while the element it names exists (not collapsed, not still loading).
  const listId = $derived(`${uid}-${isSql ? 'tables' : 'list'}`);
  const listMounted = $derived(
    isSql ? !tables.isPending && !failedEmpty(tables) && expanded : sourceOpen
  );

  function toggleList() {
    if (isSql) toggle();
    else sourceOpen = !sourceOpen;
  }

  function toggleDb(d: string) {
    openDb = openDb === d ? null : d;
    collFilter = '';
  }

  // The unlock prompt and the Credentials page live in the desktop window: a browser client can
  // only Retry.
  const canUnlock = $derived(backend.can('vault_status'));

  /** Asks once, on the click: nothing here prompts by itself. Once open, every source that was
   *  waiting on the vault connects, not only this one. */
  async function unlock() {
    try {
      if (!(await vaultGate.ensureUnlocked('Unlock to connect to your databases.'))) return;
    } catch (e) {
      toast.error('Could not unlock the vault', getErrorMessage(e));
      return;
    }
    await client.refetchQueries({
      type: 'active',
      // Only what failed on the vault: a bad Mongo filter or a source that is down would just fail
      // again, after waiting out its timeout once more.
      predicate: (q) => q.queryKey[0] === 'database' && isLocked(q.state.error),
    });
  }

  const toggleEdit = createMutation(() => ({
    mutationFn: (editable: boolean) => setEditable(source.id, editable),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.database.sources }),
    onError: (e: unknown) => toast.error('Could not toggle editing', String(e)),
  }));
</script>

{#snippet pending(text: string, pad: string)}
  <p role="status" class="flex items-center gap-1.5 text-xs text-muted-foreground {pad}">
    <Spinner class="size-3 shrink-0 animate-spin" />
    {text}
  </p>
{/snippet}

<!-- A source that failed to connect: the reason, Retry, Unlock when the vault is what is locked, and
     the vault when the server wanted a real login. Also the banner over a list that was loaded and
     then failed to refresh. -->
{#snippet failed(q: { error: unknown; isFetching: boolean }, retry: () => unknown, pad: string)}
  {@const reason = getErrorMessage(q.error, 'Could not connect')}
  <div role="alert" class="space-y-1 pr-2 {pad}">
    <p class="text-xs break-words text-destructive">{reason}</p>
    <div class="flex flex-wrap gap-1">
      {#if canUnlock && isLocked(q.error)}
        <Button variant="outline" size="sm" class="h-6 gap-1 px-2 text-xs" onclick={unlock}>
          <KeyRound class="size-3" />
          Unlock vault
        </Button>
      {/if}
      <Button
        variant="outline"
        size="sm"
        class="h-6 gap-1 px-2 text-xs"
        aria-disabled={q.isFetching}
        onclick={() => !q.isFetching && retry()}
      >
        <RotateCw class="size-3 {q.isFetching ? 'animate-spin' : ''}" />
        Retry
      </Button>
      {#if canUnlock && wantsVaultCredential(source.id, reason)}
        <Button variant="outline" size="sm" class="h-6 gap-1 px-2 text-xs" href="/credentials">
          <KeyRound class="size-3" />
          Save a vault credential
        </Button>
      {/if}
    </div>
  </div>
{/snippet}

<div class="space-y-1">
  <div class="flex items-center gap-2 px-2 py-1 text-sm font-medium" title={source.detail}>
    <Button
      variant="ghost"
      size="icon"
      class="size-5"
      aria-label="{source.label} {isSql ? 'tables' : 'databases'}"
      aria-expanded={listOpen}
      aria-controls={listMounted ? listId : undefined}
      onclick={toggleList}
    >
      <ChevronRight class="h-3 w-3 transition-transform {listOpen ? 'rotate-90' : ''}" />
    </Button>
    {#if engine.devicon}
      <TechIcon icon={engine.devicon} size="sm" class="shrink-0" />
    {:else}
      <Database class="h-4 w-4 shrink-0 text-muted-foreground" />
    {/if}
    <span class="min-w-0 flex-1 break-words">{source.label}</span>
    <Badge variant="outline" class="shrink-0 text-[10px] font-normal">{engine.label}</Badge>
  </div>
  {#if isSql}
    {#if isPortalSelf}
      <p class="px-2 text-xs text-muted-foreground">
        Portal's own data, not a sample. Turn editing on only to change what Portal stores.
      </p>
    {/if}
    <div class="flex items-center gap-2 px-2 text-xs text-muted-foreground">
      <Switch
        id="{uid}-edit"
        checked={source.editable}
        onCheckedChange={(v) => toggleEdit.mutate(v)}
        disabled={toggleEdit.isPending}
        aria-label="Enable editing for {source.label}"
        class="shrink-0"
      />
      <Label for="{uid}-edit" class="text-xs font-normal">
        {source.editable ? 'Editing enabled' : 'Enable editing'}
      </Label>
    </div>
  {/if}
  {#if isRedis || isMongo}
    {#if sourceOpen}
      <div id="{uid}-list" class="space-y-1">
        {#if isRedis}
          {#if working(redisDbs)}
            {@render pending('Connecting...', 'px-6')}
          {:else if failedEmpty(redisDbs)}
            {@render failed(redisDbs, () => redisDbs.refetch(), 'px-6')}
          {:else}
            {#if redisDbs.isError}
              {@render failed(redisDbs, () => redisDbs.refetch(), 'px-6')}
            {/if}
            {#each redisDbs.data ?? [] as d (d.index)}
              <Button
                variant={selected === `db${d.index}` ? 'secondary' : 'ghost'}
                aria-current={selected === `db${d.index}` ? 'true' : undefined}
                size="sm"
                class="h-7 w-full justify-start gap-2 pl-6"
                onclick={() => onSelect(source.id, `db${d.index}`, String(d.index))}
              >
                <span class="truncate">db{d.index}</span>
                <span
                  class="ml-auto text-xs text-muted-foreground tabular-nums"
                  title={d.keys === null ? 'Key count unavailable' : undefined}
                >
                  {d.keys ?? '—'}
                </span>
              </Button>
            {/each}
            {#if redisDbs.data?.some((d) => d.keys === null)}
              <p class="px-6 text-xs text-muted-foreground">
                Key counts unavailable: this user may not run INFO. A database listed here may be
                empty, or may not exist on this server.
              </p>
            {/if}
          {/if}
        {:else if working(dbs)}
          {@render pending('Connecting...', 'px-6')}
        {:else if failedEmpty(dbs)}
          {@render failed(dbs, () => dbs.refetch(), 'px-6')}
        {:else}
          {#if dbs.isError}
            {@render failed(dbs, () => dbs.refetch(), 'px-6')}
          {/if}
          {#each dbs.data ?? [] as d (d)}
            <Button
              variant="ghost"
              size="sm"
              class="h-7 w-full justify-start gap-2 pl-4"
              aria-expanded={openDb === d}
              onclick={() => toggleDb(d)}
            >
              <ChevronRight
                class="h-3 w-3 shrink-0 transition-transform {openDb === d ? 'rotate-90' : ''}"
              />
              <span class="truncate">{d}</span>
            </Button>
            {#if openDb === d}
              {#if working(collections)}
                {@render pending('Loading collections...', 'px-9')}
              {:else if failedEmpty(collections)}
                {@render failed(collections, () => collections.refetch(), 'px-9')}
              {:else}
                {#if collections.isError}
                  {@render failed(collections, () => collections.refetch(), 'px-9')}
                {/if}
                {#if collView.big}
                  <div class="pr-2 pl-9">
                    <Input
                      bind:value={collFilter}
                      placeholder="Filter {collections.data?.length} collections..."
                      aria-label="Filter {d} collections"
                      class="h-7 text-xs md:text-xs"
                    />
                  </div>
                  {#if collView.query}
                    <p class="px-9 text-xs text-muted-foreground tabular-nums">
                      {collView.visible.length
                        ? `${collView.visible.length} of ${collections.data?.length} collections`
                        : 'No collections match'}
                    </p>
                  {/if}
                {/if}
                {#each collView.visible as c (c)}
                  <Button
                    variant={selectedDb === d && selected === c ? 'secondary' : 'ghost'}
                    aria-current={selectedDb === d && selected === c ? 'true' : undefined}
                    size="sm"
                    class="h-7 w-full justify-start gap-2 pl-9"
                    onclick={() => onSelect(source.id, c, d)}
                  >
                    <Table2 class="h-3.5 w-3.5 shrink-0" />
                    <span class="truncate">{c}</span>
                  </Button>
                {/each}
              {/if}
            {/if}
          {/each}
        {/if}
      </div>
    {/if}
  {:else if working(tables)}
    {@render pending('Connecting...', 'px-6')}
  {:else if failedEmpty(tables)}
    {@render failed(tables, () => tables.refetch(), 'px-6')}
  {:else}
    {#if tables.isError}
      {@render failed(tables, () => tables.refetch(), 'px-6')}
    {/if}
    {#if big}
      <div class="px-2">
        <Input
          bind:value={filter}
          placeholder="Filter {allTables.length} tables..."
          aria-label="Filter {source.label} tables"
          class="h-7 text-xs md:text-xs"
        />
      </div>
      {#if query}
        <p class="px-6 text-xs text-muted-foreground tabular-nums">
          {visible.length ? `${visible.length} of ${allTables.length} tables` : 'No tables match'}
        </p>
      {/if}
    {/if}
    {#if expanded}
      <div id="{uid}-tables" class="space-y-1">
        {#each visible as t (t.name)}
          <Button
            variant={selected === t.name ? 'secondary' : 'ghost'}
            aria-current={selected === t.name ? 'true' : undefined}
            size="sm"
            class="h-7 w-full justify-start gap-2 pl-6"
            onclick={() => onSelect(source.id, t.name)}
          >
            {#if t.kind === 'view'}<Eye class="h-3.5 w-3.5" />{:else}<Table2
                class="h-3.5 w-3.5"
              />{/if}
            <span class="truncate">{t.name}</span>
            <span class="ml-auto text-xs text-muted-foreground">{t.kind}</span>
          </Button>
        {/each}
      </div>
    {/if}
  {/if}
</div>
