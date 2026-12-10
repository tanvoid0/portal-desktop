<!-- Ctrl+K (Cmd+K) on a coder page: jump to any thread, whatever its provider. One dialog over the
     unified thread list; the panel that mounts it says what "open" means for a row, since Portal's
     own threads open in place and another provider's by navigating. -->
<script lang="ts">
  import * as Dialog from '$lib/components/ui/dialog';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import Search from '~icons/fa6-solid/magnifying-glass';
  import {
    moveIndex,
    searchThreads,
    threadStatusLabel,
    threadSubtitle,
  } from '../utils/threadPalette.js';
  import type { CoderThread } from '../types.js';

  interface Props {
    rows: CoderThread[];
    /** The thread on screen, marked in the list. */
    selectedId?: string | null;
    /** The first read of the list is still out: not the same as having no threads. */
    loading?: boolean;
    /** Why the list could not be read, said instead of an empty list. */
    error?: string | null;
    onOpen: (thread: CoderThread) => void;
  }

  let { rows, selectedId = null, loading = false, error = null, onOpen }: Props = $props();

  const LIST_ID = 'coder-thread-palette';

  let open = $state(false);
  let query = $state('');
  let active = $state(0);

  const results = $derived(searchThreads(rows, query));
  // The list can shrink under the highlight (a poll, a deleted thread).
  const activeIndex = $derived(Math.min(active, Math.max(results.length - 1, 0)));

  function show() {
    query = '';
    active = 0;
    open = true;
  }

  // The highlight follows the pointer only while it moves. Scrolling with the arrow keys slides
  // rows under a pointer that is standing still, and that must not take the highlight away.
  let pointer = { x: -1, y: -1 };
  function hover(index: number, e: PointerEvent) {
    if (e.clientX === pointer.x && e.clientY === pointer.y) return;
    pointer = { x: e.clientX, y: e.clientY };
    active = index;
  }

  function choose(thread: CoderThread | undefined) {
    if (!thread) return;
    open = false;
    onOpen(thread);
  }

  function onWindowKeydown(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat) return;
    if (e.key.toLowerCase() !== 'k' || e.defaultPrevented) return;
    // A terminal keeps its Ctrl+K: it is the shell's kill-line there.
    if (e.target instanceof Element && e.target.closest('.xterm')) return;
    if (open) {
      e.preventDefault();
      open = false;
      return;
    }
    // Another dialog (a confirm, the commit dialog) owns the keyboard until it closes. Not this
    // one: it stays in the DOM for its exit animation, and Esc then Ctrl+K must still reopen it.
    if (document.querySelector('[role="dialog"]:not([data-thread-palette]), [role="alertdialog"]'))
      return;
    e.preventDefault();
    show();
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = moveIndex(activeIndex, e.key === 'ArrowDown' ? 1 : -1, results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(results[activeIndex]);
    }
  }

  $effect(() => {
    if (!open) return;
    document.getElementById(`${LIST_ID}-opt-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  });
</script>

<svelte:window onkeydown={onWindowKeydown} />

<Dialog.Root bind:open>
  <Dialog.Content
    showCloseButton={false}
    data-thread-palette
    class="flex max-h-[min(32rem,80vh)] flex-col gap-0 p-0 sm:max-w-xl"
  >
    <Dialog.Title class="sr-only">Go to a thread</Dialog.Title>
    <Dialog.Description class="sr-only">
      Search every thread by title, folder, model or provider, then press Enter to open it.
    </Dialog.Description>

    <div class="divider-edge-b divider-edge-full flex items-center gap-3 px-4 py-3">
      <Search class="h-4 w-4 shrink-0 text-muted-foreground" />
      <Input
        bind:value={query}
        oninput={() => (active = 0)}
        onkeydown={onInputKeydown}
        placeholder="Go to a thread…"
        autocomplete="off"
        spellcheck={false}
        role="combobox"
        aria-expanded="true"
        aria-controls={LIST_ID}
        aria-activedescendant={results.length ? `${LIST_ID}-opt-${activeIndex}` : undefined}
        class="h-8 flex-1 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
      />
    </div>

    <div
      id={LIST_ID}
      role="listbox"
      aria-label="Threads"
      class="min-h-0 flex-1 overflow-y-auto p-1"
    >
      {#each results as thread, i (thread.id)}
        {@const status = threadStatusLabel(thread.status)}
        <Button
          id="{LIST_ID}-opt-{i}"
          type="button"
          variant="ghost"
          role="option"
          aria-selected={i === activeIndex}
          tabindex={-1}
          class="h-auto w-full justify-start gap-3 px-3 py-2 text-left font-normal {i ===
          activeIndex
            ? 'bg-accent text-accent-foreground'
            : ''}"
          onpointermove={(e) => hover(i, e)}
          onclick={() => choose(thread)}
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium"
              >{thread.title || 'Untitled session'}</span
            >
            <span class="block truncate text-xs text-muted-foreground"
              >{threadSubtitle(thread)}</span
            >
          </span>
          {#if status}
            <Badge variant="outline" class="shrink-0 text-xs">{status}</Badge>
          {/if}
          {#if thread.id === selectedId}
            <span class="shrink-0 text-xs text-muted-foreground">Open</span>
          {/if}
        </Button>
      {:else}
        <p class="px-3 py-8 text-center text-sm text-muted-foreground">
          {#if loading && !rows.length}
            Loading threads…
          {:else if error && !rows.length}
            Could not read the threads: {error}
          {:else if rows.length}
            No thread matches “{query.trim()}”.
          {:else}
            No threads yet.
          {/if}
        </p>
      {/each}
    </div>

    <div
      class="divider-edge-t divider-edge-full flex items-center gap-4 px-4 py-2 text-xs text-muted-foreground"
    >
      <span>↑↓ Move</span>
      <span>Enter Open</span>
      <span>Esc Close</span>
    </div>
  </Dialog.Content>
</Dialog.Root>
