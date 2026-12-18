<script lang="ts">
  import EditScopeSwitch from './EditScopeSwitch.svelte';
  import { isSystemCollection, systemScope } from '../utils/editScope';
  import { createQuery, keepPreviousData, useQueryClient } from '@tanstack/svelte-query';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { PageLoading, PageError } from '$lib/components/shell';
  import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
  } from '$lib/components/ui/alert-dialog';
  import { toast } from '$lib/utils/toast';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { mongoDelete, mongoFind, mongoInsert, mongoReplace } from '../api/databaseApi';
  import {
    confirmDiscardEdits,
    documentCount,
    idLabel,
    idProblem,
    isDirty,
    NEW_DOCUMENT_TEXT,
    nextPage,
    pageWhenEmpty,
  } from '../utils/mongoPane';
  import type { MongoDoc } from '../generated';

  interface Props {
    sourceId: string;
    db: string;
    collection: string;
    /** Scopes the source has editing switched on for (`DbSource.editableScopes`). */
    scopes?: string[];
    /** Tells the page whether the editor holds unsaved text, so it can ask before leaving. */
    onDirtyChange?: (dirty: boolean) => void;
  }
  let { sourceId, db, collection, scopes = [], onDirtyChange = () => {} }: Props = $props();
  const dbEditable = $derived(scopes.includes(db));
  const systemEditable = $derived(scopes.includes(systemScope(db)));
  // A system.* collection also needs its own switch on top of the database's.
  const editable = $derived(dbEditable && (!isSystemCollection(collection) || systemEditable));

  const PAGE_SIZE = 50;
  const client = useQueryClient();

  /**
   * The document editor keeps a bounded height and scrolls inside itself. The vendored
   * Textarea sizes to its content (`field-sizing-content`), which makes a large document
   * thousands of px tall and pushes Save / Delete off screen; `field-sizing-fixed` wins in `cn()`.
   */
  const EDITOR_CLASS =
    'field-sizing-fixed h-[clamp(12rem,calc(100vh-24rem),40rem)] overflow-auto font-mono text-xs';

  let filterText = $state('');
  let filter = $state(''); // the applied filter (set on Enter)
  let page = $state(0);
  // raw: a deep proxy would break the `selected === d` highlight check.
  let selected = $state.raw<MongoDoc | 'new' | null>(null);
  let draft = $state('');
  // The text the editor was loaded with: a `draft` that differs from it is an unsaved edit.
  let baseline = $state('');
  const dirty = $derived(isDirty(selected !== null, draft, baseline));
  $effect(() => onDirtyChange(dirty));
  $effect(() => () => onDirtyChange(false)); // this pane is going away: nothing left to lose
  // Save / Delete cannot work on a document with a null or missing `_id`; say so.
  const problem = $derived(selected === null || selected === 'new' ? null : idProblem(selected));

  const docs = createQuery(() => ({
    queryKey: queryKeys.database.mongoDocs(sourceId, db, collection, filter, page),
    queryFn: () => mongoFind(sourceId, db, collection, filter, PAGE_SIZE, page * PAGE_SIZE),
    retry: false,
    // Another client may write to the collection: re-opening it reads again (QA-388).
    staleTime: 0,
    // The previous page stays on screen while the next one loads, so Prev / Next (and the focus on
    // them) are not torn down by a "Loading..." in between, and the new page is announced in place.
    placeholderData: keepPreviousData,
  }));

  // An empty page reached while the total claimed there was more (a stale or lower-bound total):
  // Next must stop there, or it would jump back and look broken. Cleared by a new filter and by
  // a write. The note waits for a refetch, so a delete that corrects the total shows none.
  let dry = $state<number | null>(null); // index of that empty page
  const next = $derived(
    docs.data ? nextPage(page, docs.data.total, PAGE_SIZE, dry) : ('available' as const)
  );

  // The page ran dry (its last document was deleted here or elsewhere): step back to a page that
  // has documents instead of stranding the pane on "No documents." (QA-254). The open document
  // is not in the list any more; an unsaved edit stays, so it is not lost behind the owner's back.
  $effect(() => {
    const d = docs.data;
    // Not the placeholder: that is the page before this one, and says nothing about this page.
    if (!d || docs.isPlaceholderData || d.docs.length > 0 || page === 0) return;
    dry = page;
    page = pageWhenEmpty(page, d.total, PAGE_SIZE);
    if (selected !== 'new' && !dirty) selected = null;
  });

  const ns = $derived(`${db}.${collection}`);

  // The list is one Tab stop (roving tabindex), not one per document: Tab reaches the editor in a
  // press, and the arrow keys move within the list (QA-248). `stopRow` is the row Tab lands on.
  let listEl = $state<HTMLElement | null>(null);
  let stopRow = $state(0);

  function rowKey(e: KeyboardEvent, i: number, count: number) {
    const to =
      e.key === 'ArrowDown'
        ? i + 1
        : e.key === 'ArrowUp'
          ? i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? count - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    listEl
      ?.querySelectorAll<HTMLElement>('[role="option"]')
      [Math.min(Math.max(to, 0), count - 1)]?.focus();
  }

  /**
   * Runs `action` now, or once the owner agrees to lose the unsaved text in the editor (QA-253).
   * Everything that replaces the editor goes through it: another document, New document, a filter
   * and paging.
   */
  async function unlessDirty(action: () => void) {
    if (dirty && !(await confirmDiscardEdits())) {
      return;
    }
    action();
  }

  function applyFilter() {
    void unlessDirty(() => {
      filter = filterText.trim();
      page = 0;
      stopRow = 0;
      dry = null;
      selected = null;
    });
  }

  function pick(d: MongoDoc | 'new') {
    if (d !== 'new' && docs.isPlaceholderData) return; // a row of the list that is being replaced
    void unlessDirty(() => {
      const text = d === 'new' ? NEW_DOCUMENT_TEXT : d.json;
      selected = d;
      draft = text;
      baseline = text;
    });
  }

  /** A page change closes the open document: it is no longer in the list (QA-245). */
  function goToPage(delta: number) {
    if (docs.isPlaceholderData) return; // the last step has not arrived yet
    void unlessDirty(() => {
      page += delta;
      stopRow = 0;
      selected = null;
    });
  }

  /** JSON.parse only validates; the exact draft text is what gets sent. */
  function validJson(): boolean {
    try {
      JSON.parse(draft);
      return true;
    } catch (e) {
      toast.error('Invalid JSON', getErrorMessage(e));
      return false;
    }
  }

  // Own dialog (not confirmAction): a document can be KBs, so the op text
  // scrolls in a <pre> and Confirm stays on screen.
  let confirm = $state<{
    text: string;
    title: string;
    op: () => Promise<unknown>;
    done: string;
    destructive: boolean;
  } | null>(null);
  let confirmOpen = $state(false);

  function ask(
    text: string,
    title: string,
    op: () => Promise<unknown>,
    done: string,
    destructive = false
  ) {
    confirm = { text, title, op, done, destructive };
    confirmOpen = true;
  }

  let busy = $state(false);

  async function proceed() {
    const c = confirm;
    if (busy) return;
    confirmOpen = false; // AlertDialogAction does not close the dialog by itself
    if (!c) return;
    busy = true;
    try {
      await c.op();
      toast.success(c.done);
      selected = null;
      dry = null; // the write changed the list: what was learned about its end no longer holds
      client.invalidateQueries({
        queryKey: queryKeys.database.mongoCollection(sourceId, db, collection),
      });
    } catch (e) {
      toast.error(`${c.title} failed`, getErrorMessage(e, 'The server rejected the request'));
    } finally {
      busy = false;
    }
  }

  function save() {
    if (selected === null || !validJson()) return;
    if (selected === 'new') {
      ask(
        `${ns}.insertOne(${draft})`,
        'Insert document',
        () => mongoInsert(sourceId, db, collection, draft),
        'Document inserted'
      );
    } else {
      const id = selected.id!;
      ask(
        `${ns}.replaceOne({_id: ${id}}, ${draft})`,
        'Replace document',
        () => mongoReplace(sourceId, db, collection, id, draft),
        'Document saved'
      );
    }
  }

  function remove() {
    if (selected === null || selected === 'new') return;
    const id = selected.id!;
    ask(
      `${ns}.deleteOne({_id: ${id}})`,
      'Delete document',
      () => mongoDelete(sourceId, db, collection, id),
      'Document deleted',
      true
    );
  }
</script>

<!-- @container: the list / editor split follows this pane's own width, not the window's, so it
     stacks when the app's sidebar leaves little room (QA-251). -->
<div class="@container space-y-3">
  <h2 class="truncate font-mono text-sm font-semibold" title={ns}>{ns}</h2>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
    <EditScopeSwitch {sourceId} scope={db} target="database {db}" checked={dbEditable} />
    {#if isSystemCollection(collection)}
      <EditScopeSwitch
        {sourceId}
        scope={systemScope(db)}
        target="system collections in {db}"
        checked={systemEditable}
      />
    {/if}
  </div>
  <div class="flex flex-wrap items-center gap-2">
    <Input
      bind:value={filterText}
      class="min-w-48 flex-1 font-mono text-sm"
      aria-label="Filter documents (JSON)"
      placeholder={'Filter, e.g. {"status": "active"} — Enter to apply'}
      onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && applyFilter()}
    />
    <!-- A live region, so a write's new total is announced; always rendered so its updates are. -->
    <span role="status" class="text-xs text-muted-foreground tabular-nums">
      {#if docs.data}{documentCount(docs.data.total)}{/if}
    </span>
    <Button variant="outline" size="sm" disabled={docs.isFetching} onclick={() => docs.refetch()}
      >Refresh</Button
    >
    {#if editable}
      <Button variant="outline" size="sm" onclick={() => pick('new')}>New document</Button>
    {/if}
  </div>

  {#if docs.isPending}
    <PageLoading message="Loading documents..." />
  {:else if docs.isError}
    <div role="alert">
      <PageError
        title="Query failed"
        message={getErrorMessage(docs.error, 'The query failed')}
        onRetry={() => docs.refetch()}
      />
    </div>
  {:else}
    <div class="grid grid-cols-1 gap-3 @2xl:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
      <div
        aria-busy={docs.isPlaceholderData}
        class="max-h-48 overflow-y-auto rounded-md border p-1 @2xl:max-h-[calc(100vh-18rem)] {docs.isPlaceholderData
          ? 'opacity-60'
          : ''}"
      >
        {#if docs.data.docs.length > 0}
          {@const count = docs.data.docs.length}
          <div bind:this={listEl} role="listbox" aria-label="Documents in {ns}" class="space-y-1">
            {#each docs.data.docs as d, i (d.id ?? i)}
              <Button
                role="option"
                aria-selected={selected === d}
                tabindex={i === Math.min(stopRow, count - 1) ? 0 : -1}
                variant={selected === d ? 'secondary' : 'ghost'}
                size="sm"
                class="h-7 w-full justify-start font-mono text-xs"
                title={d.id ?? undefined}
                onfocus={() => (stopRow = i)}
                onkeydown={(e: KeyboardEvent) => rowKey(e, i, count)}
                onclick={() => pick(d)}
              >
                <span class="truncate">{idLabel(d.id)}</span>
              </Button>
            {/each}
          </div>
        {/if}
        <!-- Always rendered and filled afterwards, so a page that turns out empty is announced. -->
        <p
          role="status"
          class={docs.data.docs.length === 0 ? 'p-2 text-sm text-muted-foreground' : 'sr-only'}
        >
          {#if docs.data.docs.length === 0}No documents.{/if}
        </p>
      </div>

      <div class="min-w-0 space-y-2">
        {#if selected === null}
          <p class="text-sm text-muted-foreground">Select a document.</p>
        {:else}
          <Textarea
            bind:value={draft}
            aria-label="Document JSON"
            readonly={!editable}
            class={EDITOR_CLASS}
            spellcheck={false}
          />
          {#if editable}
            <div class="flex items-center gap-2">
              <Button size="sm" onclick={save} disabled={problem !== null}>
                {selected === 'new' ? 'Insert' : 'Save'}
              </Button>
              {#if selected !== 'new'}
                <Button
                  variant="destructive"
                  size="sm"
                  onclick={remove}
                  disabled={problem !== null}
                >
                  Delete
                </Button>
              {/if}
              {#if dirty}
                <span class="text-xs text-muted-foreground">Unsaved changes</span>
              {/if}
            </div>
            {#if problem}
              <p class="text-xs text-muted-foreground">{problem}</p>
            {/if}
          {:else if dirty}
            <!-- Editing was switched off with text still in the editor: it cannot be saved. -->
            <p class="text-xs text-muted-foreground">
              Unsaved changes. Editing is switched off here, so they cannot be saved.
            </p>
          {/if}
        {/if}
      </div>
    </div>

    <div class="flex items-center gap-2">
      <Button variant="outline" size="sm" disabled={page === 0} onclick={() => goToPage(-1)}>
        Prev
      </Button>
      <span role="status" class="text-xs text-muted-foreground tabular-nums">Page {page + 1}</span>
      <Button
        variant="outline"
        size="sm"
        disabled={next !== 'available'}
        onclick={() => goToPage(1)}
      >
        Next
      </Button>
      {#if next === 'dry' && !docs.isFetching}
        <span class="text-xs text-muted-foreground">No more documents</span>
      {/if}
    </div>
  {/if}
</div>

<AlertDialog bind:open={confirmOpen}>
  <AlertDialogContent class="sm:max-w-2xl">
    <AlertDialogHeader>
      <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
    </AlertDialogHeader>
    <pre
      class="max-h-[50vh] overflow-auto rounded-md border bg-muted p-2 text-xs break-all whitespace-pre-wrap">{confirm?.text}</pre>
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
