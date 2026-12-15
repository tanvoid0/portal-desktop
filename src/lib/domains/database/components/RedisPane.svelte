<script lang="ts">
  import EditScopeSwitch from './EditScopeSwitch.svelte';
  import { createInfiniteQuery, createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { Alert, AlertDescription } from '$lib/components/ui/alert';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import { Checkbox } from '$lib/components/ui/checkbox';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { Textarea } from '$lib/components/ui/textarea';
  import * as Table from '$lib/components/ui/table';
  import { PageLoading, PageError } from '$lib/components/shell';
  import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
  } from '$lib/components/ui/alert-dialog';
  import Copy from '~icons/fa6-solid/copy';
  import { cn } from '$lib/utils';
  import { toast } from '$lib/utils/toast';
  import { copyText } from '$lib/domains/shared/utils/clipboard';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import {
    isRedisConflict,
    isRedisVanished,
    listSources,
    redisGet,
    redisPreview,
    redisScan,
    redisWrite,
  } from '../api/databaseApi';
  import type { RedisValue, RedisWrite } from '../generated';
  import { escapeKeyName, hasHiddenChars, parseTtl } from '../utils/redisPane';

  interface Props {
    sourceId: string;
    /** Logical database index. */
    db: number;
    editable?: boolean;
  }
  let { sourceId, db, editable = false }: Props = $props();

  const uid = $props.id();
  const client = useQueryClient();

  // Which server this pane is on (QA-258): the page's own sources query, so nothing new is fetched.
  const source = createQuery(() => ({
    queryKey: queryKeys.database.sources,
    queryFn: listSources,
    select: (all) => all.find((s) => s.id === sourceId),
  }));
  const sourceName = $derived(source.data?.label ?? sourceId);
  const sourceWhere = $derived(
    source.data?.detail ? `${sourceName} (${source.data.detail})` : sourceName
  );

  /**
   * Value editors keep a bounded height and scroll inside themselves. The vendored
   * Textarea sizes to its content (`field-sizing-content`), which makes a large value
   * thousands of px tall and pushes Save off screen; `field-sizing-fixed` wins in `cn()`.
   */
  const EDITOR_CLASS =
    'field-sizing-fixed h-[clamp(12rem,calc(100vh-24rem),40rem)] overflow-auto font-mono text-xs';

  let patternText = $state('');
  let pattern = $state(''); // the applied pattern (set on Enter)
  let selected = $state<string | null>(null);
  let creating = $state(false); // the New key form (a separate flag: "new" is a legal key)
  let draft = $state('');
  // New key: empty = no expiry. Edit: empty = keep the current TTL (KEEPTTL), a number
  // = set it (EX n), "Remove expiry" = drop it.
  let ttlText = $state('');
  let dropTtl = $state(false);
  let newKey = $state('');
  // Set when a save / delete was refused because the key changed under the editor
  // (`gone`: it no longer exists at all).
  let conflict = $state<{ message: string; gone: boolean } | null>(null);

  const keys = createInfiniteQuery(() => ({
    queryKey: queryKeys.database.redisKeys(sourceId, db, pattern),
    queryFn: ({ pageParam }) => redisScan(sourceId, db, pattern, pageParam),
    initialPageParam: '0',
    getNextPageParam: (last) => (last.cursor === '0' ? undefined : last.cursor),
    retry: false,
  }));
  // SCAN can repeat a key across pages.
  const keyList = $derived([...new Set(keys.data?.pages.flatMap((p) => p.keys) ?? [])]);

  const value = createQuery(() => ({
    queryKey: queryKeys.database.redisValue(sourceId, db, selected ?? ''),
    queryFn: () => redisGet(sourceId, db, selected!),
    enabled: selected !== null,
    retry: false,
    staleTime: 0, // refetch on open; a save is still checked against `version` in the backend
    refetchOnWindowFocus: false, // would clobber an unsaved draft
  }));

  // Reset the editor whenever a (re)loaded value arrives.
  $effect(() => {
    const v = value.data;
    if (!v) return;
    draft = v.text ?? '';
    ttlText = '';
    dropTtl = false;
    conflict = null;
  });

  function applyPattern() {
    pattern = patternText.trim();
    selected = null;
  }

  function pick(k: string) {
    creating = false;
    conflict = null;
    selected = k;
  }

  function startCreate() {
    creating = true;
    selected = null;
    conflict = null;
    newKey = '';
    draft = '';
    ttlText = '';
    dropTtl = false;
  }

  // Own dialog (not confirmAction): the command text can be long, so it scrolls
  // in a <pre> and Confirm stays on screen.
  let confirm = $state<{
    text: string;
    title: string;
    /** The server the command runs on (the title has the database). */
    where: string;
    write: RedisWrite;
    done: string;
    destructive: boolean;
    /** An edit / delete is version-checked by the backend; this says how far the check reaches. */
    note: string | null;
  } | null>(null);
  let confirmOpen = $state(false);

  async function ask(write: RedisWrite, title: string, done: string, destructive = false) {
    try {
      const text = await redisPreview(sourceId, db, write);
      const guarded = write.op === 'del' || !write.create;
      const note = guarded ? guardNote(value.data) : null;
      confirm = {
        text,
        title: `${title} · db ${db}`,
        where: sourceWhere,
        write,
        done,
        destructive,
        note,
      };
      confirmOpen = true;
    } catch (e) {
      toast.error(`${title} failed`, String(e));
    }
  }

  let busy = $state(false);

  async function proceed() {
    const c = confirm;
    if (busy) return;
    confirmOpen = false; // AlertDialogAction does not close the dialog by itself
    if (!c) return;
    busy = true;
    try {
      await redisWrite(sourceId, db, c.write);
      toast.success(c.done);
      if (c.write.op === 'del' || creating) {
        selected = null;
        creating = false;
      }
      client.invalidateQueries({ queryKey: queryKeys.database.redisDb(sourceId, db) });
      client.invalidateQueries({ queryKey: queryKeys.database.redisDatabases(sourceId) });
    } catch (e) {
      if (isRedisConflict(e)) onConflict(c, e);
      else toast.error(`${c.title} failed`, String(e));
    } finally {
      busy = false;
    }
  }

  /**
   * The backend refused the write: the key is not what the editor loaded. The draft is
   * kept so it can be copied out; the list and counts are refreshed (not the value, which
   * would replace the draft) and the user chooses to reload.
   */
  function onConflict(c: { title: string; write: RedisWrite }, e: unknown) {
    const message = getErrorMessage(e);
    const gone = isRedisVanished(e);
    toast.error(`${c.title} failed`, message);
    client.invalidateQueries({ queryKey: queryKeys.database.redisKeys(sourceId, db, pattern) });
    client.invalidateQueries({ queryKey: queryKeys.database.redisDatabases(sourceId) });
    if (gone && c.write.op === 'del') {
      selected = null; // deleted already: nothing left to show, and no draft to keep
      creating = false;
    } else {
      conflict = { message, gone }; // an edit keeps its draft
    }
  }

  function reloadKey() {
    conflict = null;
    value.refetch(); // the effect above then replaces the draft with the current value
  }

  /** The edited key is gone: keep the text and offer to put it back as a new key. */
  function createFromDraft() {
    if (selected === null) return;
    newKey = selected;
    selected = null;
    conflict = null;
    creating = true;
    if (dropTtl) ttlText = ''; // "Remove expiry" has no meaning for a new key (it has none)
    dropTtl = false;
  }

  /** How far the backend's version check reaches for the key on screen (see `redis.rs`). */
  function guardNote(v: RedisValue | undefined): string {
    const whole = 'Runs only if the key has not changed since you opened it.';
    if (!v) return whole;
    if (v.kind === 'string') {
      return v.truncated
        ? 'Checks only the first 1 MiB: changes after that are not detected.'
        : whole;
    }
    if (HEADERS[v.kind]) {
      return v.truncated
        ? `Checks only the part shown (${v.items.length} of ${v.len} entries): changes elsewhere in this key are not detected.`
        : whole;
    }
    return 'Checks only the key type: changes inside this key are not detected.';
  }

  /** The TTL box as typed; what it means when empty depends on new key / edit. */
  const ttlParsed = $derived(parseTtl(ttlText));
  /** A box the next Save would refuse (not shown while "Remove expiry" has the box disabled). */
  const ttlInvalid = $derived(!dropTtl && !ttlParsed.ok);

  /** New key: empty = no expiry, else whole seconds from 1 to the largest `parseTtl` takes. */
  function newTtl(): number | null | undefined {
    if (!ttlParsed.ok) {
      toast.error('Invalid TTL', ttlParsed.message);
      return undefined;
    }
    return ttlParsed.seconds;
  }

  /** The key had an expiry when it was loaded. */
  const hadTtl = $derived((value.data?.ttl ?? -1) >= 0);

  /**
   * Edit: untouched box = keep the current TTL, a number = set it, "Remove expiry" = drop it.
   * A key with no expiry has nothing to keep: plain `SET .. XX` (KEEPTTL needs Redis 6).
   */
  function editTtl(): { ttl: number | null; keepTtl: boolean } | undefined {
    if (dropTtl) return { ttl: null, keepTtl: false };
    if (!ttlParsed.ok) {
      toast.error('Invalid TTL', ttlParsed.message);
      return undefined;
    }
    if (ttlParsed.seconds === null) return { ttl: null, keepTtl: hadTtl };
    return { ttl: ttlParsed.seconds, keepTtl: false };
  }

  function save() {
    if (!creating && selected === null) return;
    if (creating) {
      const t = newTtl();
      if (t === undefined) return;
      ask(
        {
          op: 'set',
          key: newKey,
          value: draft,
          ttl: t,
          create: true,
          keepTtl: false,
          version: null,
        },
        'New key',
        'Key created'
      );
      return;
    }
    const t = editTtl();
    if (t === undefined) return;
    ask(
      {
        op: 'set',
        key: selected!,
        value: draft,
        ttl: t.ttl,
        create: false,
        keepTtl: t.keepTtl,
        version: value.data?.version ?? null,
      },
      'Set key',
      'Key saved'
    );
  }

  function remove() {
    if (selected === null) return;
    ask(
      { op: 'del', key: selected, version: value.data?.version ?? null },
      'Delete key',
      'Key deleted',
      true
    );
  }

  const ttlHint = $derived.by(() => {
    if (dropTtl) return 'Removes the key’s expiry.';
    if (!ttlParsed.ok) return ttlParsed.message;
    if (creating) return 'TTL counts from creation; empty = no expiry.';
    if (ttlParsed.seconds === null)
      return hadTtl
        ? 'Keeps the current TTL (KEEPTTL).'
        : 'The key has no expiry; it stays that way.';
    return `Sets the TTL to ${ttlParsed.seconds} s, counted from Save.`;
  });

  /** The open key, as readable text (QA-258): the header shows it whole. */
  const openKey = $derived(selected === null ? '' : escapeKeyName(selected));

  function copyKey() {
    if (selected !== null) void copyText(selected, 'Key name copied');
  }

  const HEADERS: Record<string, string[]> = {
    hash: ['Field', 'Value'],
    list: ['#', 'Value'],
    set: ['Member'],
    zset: ['Member', 'Score'],
  };
</script>

{#snippet ttlBox(placeholder: string)}
  <Input
    inputmode="numeric"
    bind:value={ttlText}
    disabled={dropTtl}
    class="w-56 max-w-full"
    aria-label="TTL in seconds"
    aria-invalid={ttlInvalid}
    aria-describedby="{uid}-ttl-hint"
    {placeholder}
  />
{/snippet}

<!-- The pane sizes to its own width, not the window's: the page already spends a sidebar and a
     list on the left, so a viewport breakpoint would put the key list and the value side by side
     in 200-400 px (QA-251). Below 42rem they stack. -->
<div class="@container space-y-3">
  <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
    <h3 class="text-sm font-semibold">{sourceName}</h3>
    <Badge variant="secondary" class="font-mono text-[10px]">db{db}</Badge>
    {#if source.data?.detail}
      <span class="font-mono text-xs break-all text-muted-foreground">{source.data.detail}</span>
    {/if}
  </div>
  <EditScopeSwitch {sourceId} scope={String(db)} target="db{db}" checked={editable} />
  <div class="flex flex-wrap items-center gap-2">
    <Input
      bind:value={patternText}
      class="min-w-48 flex-1 font-mono text-sm"
      placeholder="Pattern, e.g. user:* — Enter to apply"
      aria-label="Key pattern"
      onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && applyPattern()}
    />
    {#if editable}
      <Button variant="outline" size="sm" onclick={startCreate}>New key</Button>
    {/if}
  </div>

  {#if keys.isPending}
    <PageLoading message="Scanning keys..." />
  {:else if keys.isError}
    <PageError
      title="Scan failed"
      message={getErrorMessage(keys.error)}
      onRetry={() => keys.refetch()}
    />
  {:else}
    <div class="grid grid-cols-1 gap-3 @2xl:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
      <div
        class="max-h-56 space-y-1 overflow-y-auto rounded-md border p-1 @2xl:max-h-[calc(100vh-18rem)]"
      >
        {#each keyList as k (k)}
          {@const label = escapeKeyName(k)}
          <Button
            variant={selected === k ? 'secondary' : 'ghost'}
            size="sm"
            class="h-7 w-full justify-start font-mono text-xs"
            title={label}
            aria-current={selected === k ? 'true' : undefined}
            onclick={() => pick(k)}
          >
            <span
              class={cn(
                'truncate',
                hasHiddenChars(k) &&
                  'text-amber-700 underline decoration-dotted dark:text-amber-400'
              )}>{label}</span
            >
          </Button>
        {:else}
          <p class="p-2 text-sm text-muted-foreground">No keys.</p>
        {/each}
        {#if keys.hasNextPage}
          <Button
            variant="outline"
            size="sm"
            class="w-full"
            disabled={keys.isFetchingNextPage}
            onclick={() => keys.fetchNextPage()}
          >
            Load more
          </Button>
        {/if}
      </div>

      <div class="max-w-5xl min-w-0 space-y-2">
        {#if !creating && selected !== null}
          <!-- Which key this panel is about, in full (the list row is cut and may be scrolled away). -->
          <div class="flex items-start gap-2">
            <span class="shrink-0 pt-1 text-xs text-muted-foreground">Key</span>
            <code
              class="max-h-24 min-w-0 flex-1 overflow-auto rounded-md border bg-muted px-2 py-1 font-mono text-xs break-all whitespace-pre-wrap"
              title="Key name, with hidden characters written out">{openKey}</code
            >
            <Button
              variant="ghost"
              size="icon"
              class="h-7 w-7 shrink-0"
              aria-label="Copy key name"
              title="Copy key name"
              onclick={copyKey}
            >
              <Copy class="h-3.5 w-3.5" />
            </Button>
          </div>
          {#if hasHiddenChars(selected)}
            <p class="text-xs text-amber-700 dark:text-amber-400">
              This name has characters that do not show or that look like others (or spaces that run
              together); they are written out above as \u and their Unicode code point.
            </p>
          {/if}
        {/if}
        {#if creating}
          <Input
            bind:value={newKey}
            class="font-mono text-sm"
            placeholder="Key"
            aria-label="New key name"
          />
          <Textarea
            bind:value={draft}
            class={EDITOR_CLASS}
            spellcheck={false}
            placeholder="Value"
            aria-label="Value"
          />
          <div class="flex flex-wrap items-center gap-2">
            {@render ttlBox('TTL (s), empty = none')}
            <Button size="sm" onclick={save} disabled={!newKey}>Create</Button>
          </div>
          <p
            id="{uid}-ttl-hint"
            class={cn('text-xs', ttlInvalid ? 'text-destructive' : 'text-muted-foreground')}
          >
            {ttlHint}
          </p>
        {:else if selected === null}
          <p class="text-sm text-muted-foreground">Select a key.</p>
        {:else if value.isPending}
          <PageLoading message="Loading value..." />
        {:else if value.isError}
          <PageError
            title="Could not load key"
            message={getErrorMessage(value.error)}
            onRetry={() => value.refetch()}
          />
        {:else}
          {@const v = value.data}
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline">{v.kind}</Badge>
            <span>{v.ttl < 0 ? 'no expiry' : `${v.ttl}s`}</span>
            <span class="tabular-nums">len {v.len}</span>
            {#if v.truncated}
              <span>
                showing first {v.kind === 'string' ? '1 MiB' : v.items.length} of {v.len}
              </span>
            {/if}
          </div>

          {@const noEdit = v.binary || v.truncated || (v.text ?? '').includes('\r')}
          {#if conflict}
            <Alert variant="destructive">
              <AlertDescription>
                <div class="flex flex-wrap items-center gap-2">
                  <span class="min-w-0 flex-1">{conflict.message}</span>
                  {#if conflict.gone}
                    {#if editable && v.kind === 'string'}
                      <Button variant="outline" size="sm" onclick={createFromDraft}>
                        Create as new key
                      </Button>
                    {/if}
                  {:else}
                    <Button variant="outline" size="sm" onclick={reloadKey}>Reload key</Button>
                  {/if}
                </div>
              </AlertDescription>
            </Alert>
          {/if}
          {#if v.kind === 'string'}
            <Textarea
              bind:value={draft}
              readonly={!editable || noEdit}
              class={EDITOR_CLASS}
              spellcheck={false}
              aria-label="Value of the open key"
            />
            {#if v.binary}
              <p class="text-xs text-muted-foreground">Binary value, shown lossy — not editable.</p>
            {:else if v.truncated}
              <p class="text-xs text-muted-foreground">Truncated value — not editable.</p>
            {:else if noEdit}
              <p class="text-xs text-muted-foreground">
                Contains carriage returns (\r), which the editor would strip — not editable.
              </p>
            {/if}
          {:else if HEADERS[v.kind]}
            <Table.Root>
              <Table.Header>
                <Table.Row>
                  {#each HEADERS[v.kind] as h (h)}
                    <Table.Head>{h}</Table.Head>
                  {/each}
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {#each v.items as row, i (i)}
                  <Table.Row>
                    {#if v.kind === 'list'}
                      <Table.Cell class="tabular-nums">{i}</Table.Cell>
                    {/if}
                    {#each row as cell, j (j)}
                      <Table.Cell class="max-w-md font-mono text-xs break-all whitespace-pre-wrap">
                        {cell}
                      </Table.Cell>
                    {/each}
                  </Table.Row>
                {/each}
              </Table.Body>
            </Table.Root>
          {:else}
            <p class="text-sm text-muted-foreground">
              {v.kind} values are not supported for viewing
            </p>
          {/if}

          {#if editable}
            <div class="flex flex-wrap items-center gap-2">
              {#if v.kind === 'string' && !noEdit}
                {@render ttlBox(
                  v.ttl < 0 ? 'Keep current (no expiry)' : `Keep current (${v.ttl}s left at load)`
                )}
                {#if v.ttl >= 0}
                  <Checkbox id="{sourceId}-{db}-drop-ttl" bind:checked={dropTtl} />
                  <Label for="{sourceId}-{db}-drop-ttl" class="text-xs font-normal">
                    Remove expiry
                  </Label>
                {/if}
                <Button size="sm" onclick={save}>Save</Button>
              {/if}
              <Button variant="destructive" size="sm" onclick={remove}>Delete</Button>
            </div>
            {#if v.kind === 'string' && !noEdit}
              <p
                id="{uid}-ttl-hint"
                class={cn('text-xs', ttlInvalid ? 'text-destructive' : 'text-muted-foreground')}
              >
                {ttlHint}
              </p>
            {/if}
          {/if}
        {/if}
      </div>
    </div>
  {/if}
</div>

<AlertDialog bind:open={confirmOpen}>
  <AlertDialogContent class="sm:max-w-2xl">
    <AlertDialogHeader>
      <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
    </AlertDialogHeader>
    <AlertDialogDescription class="text-xs break-all">On {confirm?.where}</AlertDialogDescription>
    <pre
      class="max-h-[50vh] overflow-auto rounded-md border bg-muted p-2 text-xs break-all whitespace-pre-wrap">{confirm?.text}</pre>
    {#if confirm?.note}
      <p class="text-xs text-muted-foreground">{confirm.note}</p>
    {/if}
    <AlertDialogFooter>
      <AlertDialogCancel>Cancel</AlertDialogCancel>
      <AlertDialogAction
        class={confirm?.destructive
          ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
          : ''}
        disabled={busy}
        onclick={proceed}>Confirm</AlertDialogAction
      >
    </AlertDialogFooter>
  </AlertDialogContent>
</AlertDialog>
