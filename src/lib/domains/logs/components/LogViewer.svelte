<!--
  Live tail of the app log (`get_app_logs`): backend lines, the webview's errors
  and panics. A line opens its details; right-click for actions. Filtering happens
  here; the file on disk keeps everything.
-->
<script lang="ts" module>
  /** Lines drawn: the newest matches. Copy and export take every match. */
  const MAX_DRAWN = 500;

  const LEVELS = [
    { value: 'all', label: 'All' },
    { value: 'INFO', label: 'Info+' },
    { value: 'WARN', label: 'Warn+' },
    { value: 'ERROR', label: 'Errors' },
  ] as const;

  const SOURCES = [
    { value: 'all', label: 'All sources' },
    { value: 'backend', label: 'Backend' },
    { value: 'frontend', label: 'Frontend' },
  ];
</script>

<script lang="ts">
  import { afterNavigate, goto } from '$app/navigation';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { Checkbox } from '$lib/components/ui/checkbox';
  import { Badge } from '$lib/components/ui/badge';
  import { ScrollArea } from '$lib/components/ui/scroll-area';
  import { ToggleGroup, ToggleGroupItem } from '$lib/components/ui/toggle-group';
  import Select from '$lib/components/ui/select.svelte';
  import ContextMenuList from '$lib/components/menu/ContextMenuList.svelte';
  import type { MenuItem } from '$lib/components/menu/types';
  import { copyText } from '$lib/domains/shared/utils/clipboard';
  import { downloadTextFile } from '$lib/utils/downloadTextFile';
  import Download from '~icons/fa6-solid/download';
  import Eraser from '~icons/fa6-solid/eraser';
  import Search from '~icons/fa6-solid/magnifying-glass';
  import ArrowDown from '~icons/fa6-solid/arrow-down';
  import Pause from '~icons/fa6-solid/pause';
  import Play from '~icons/fa6-solid/play';
  import CopyIcon from '~icons/fa6-solid/copy';
  import Eye from '~icons/fa6-solid/eye';
  import LogRow from './LogRow.svelte';
  import { logTail, NO_FILTER } from '../state/logTail.svelte';
  import { filterLogs, formatLogLine, type LogFilter } from '../utils/logLines';
  import { copyItems, filterItems } from '../utils/logMenu';
  import type { LogRecord } from '../types';

  let isAtBottom = $state(true);
  let scroller = $state<HTMLElement | null>(null);
  /** The row under the last right-click, if it was on one. */
  let picked = $state<LogRecord | null>(null);
  let selection = $state('');

  $effect(() => logTail.watch());

  const inView = $derived(
    logTail.clearedAt > 0
      ? logTail.entries.filter((e) => e.seq >= logTail.clearedAt)
      : logTail.entries
  );
  const matched = $derived(filterLogs(inView, logTail.filter));
  const drawn = $derived(matched.slice(-MAX_DRAWN));
  const filtered = $derived(
    logTail.filter.search !== '' ||
      logTail.filter.minLevel !== 'all' ||
      logTail.filter.source !== 'all' ||
      logTail.filter.context !== 'all'
  );

  const contextOptions = $derived.by(() => {
    const names = new Set(inView.flatMap((e) => (e.context ? [e.context] : [])));
    // Keep the chosen one listed even when "Clear view" leaves none of it.
    if (logTail.filter.context !== 'all') names.add(logTail.filter.context);
    return [
      { value: 'all', label: 'All contexts' },
      ...[...names].sort().map((v) => ({ value: v, label: v })),
    ];
  });

  // Block bodies: returning a state assignment's value trips `assignment_value_stale`.
  function apply(patch: Partial<LogFilter>) {
    logTail.filter = { ...logTail.filter, ...patch };
  }

  function resetFilters() {
    logTail.filter = { ...NO_FILTER };
  }

  // Only a scroll the user caused switches auto-scroll off. Rows dropping off the
  // top, a burst of new lines or a window resize also move the view, and none of
  // those is "I want to stop here".
  let userScrollingUntil = 0;
  const userActed = () => (userScrollingUntil = Date.now() + 800);

  /** Wheel, touch, keys and the scrollbar (which sits outside the viewport). */
  function watchUser(node: HTMLElement) {
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    const drag = (e: PointerEvent) => e.buttons && userActed();
    for (const name of events) node.addEventListener(name, userActed, { passive: true });
    node.addEventListener('pointermove', drag, { passive: true });
    return {
      destroy() {
        for (const name of events) node.removeEventListener(name, userActed);
        node.removeEventListener('pointermove', drag);
      },
    };
  }

  function scrollToBottom() {
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
    isAtBottom = true;
  }

  function handleScroll() {
    if (!scroller) return;
    isAtBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
    if (isAtBottom || !logTail.autoScroll) return;
    if (Date.now() < userScrollingUntil) logTail.autoScroll = false;
    else scrollToBottom();
  }

  $effect(() => {
    const el = scroller;
    if (!el) return;
    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => el.removeEventListener('scroll', handleScroll);
  });

  // Follow new lines, and jump down when auto-scroll is switched back on.
  $effect(() => {
    void drawn;
    if (!logTail.autoScroll) return;
    const frame = requestAnimationFrame(scrollToBottom);
    return () => cancelAnimationFrame(frame);
  });

  // Back from a line's details while not following: return to that line. Here and
  // a frame later, because the app shell's own `afterNavigate` has just scrolled
  // every pane to the top.
  afterNavigate(() => {
    const seq = logTail.lastOpened;
    if (logTail.autoScroll || seq === null) return;
    requestAnimationFrame(() => {
      if (!scroller) return;
      scroller.querySelector(`[data-seq="${seq}"]`)?.scrollIntoView({ block: 'center' });
      isAtBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
    });
  });

  const asText = () => matched.map(formatLogLine).join('\n');
  const copyShown = () => void copyText(asText(), `Copied ${matched.length} lines`);
  const exportShown = () =>
    downloadTextFile(asText(), `logs-${new Date().toISOString().split('T')[0]}.txt`);

  function open(entry: LogRecord) {
    logTail.lastOpened = entry.seq;
  }

  function pick(event: MouseEvent) {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-seq]');
    const seq = row ? Number(row.dataset.seq) : null;
    picked = seq === null ? null : (logTail.entries.find((e) => e.seq === seq) ?? null);
    selection = window.getSelection()?.toString() ?? '';
  }

  const listItems = $derived<MenuItem[]>([
    { label: 'Copy shown lines', icon: CopyIcon, onSelect: copyShown, disabled: !matched.length },
    {
      label: 'Export shown lines',
      icon: Download,
      onSelect: exportShown,
      disabled: !matched.length,
    },
    {
      label: logTail.paused ? 'Resume' : 'Pause',
      icon: logTail.paused ? Play : Pause,
      separatorBefore: true,
      onSelect: () => (logTail.paused = !logTail.paused),
    },
    ...(filtered ? [{ label: 'Reset filters', onSelect: resetFilters }] : []),
    logTail.clearedAt > 0
      ? { label: 'Show cleared', onSelect: () => (logTail.clearedAt = 0) }
      : { label: 'Clear view', icon: Eraser, onSelect: () => logTail.clearView() },
  ]);

  const menuItems = $derived.by<MenuItem[]>(() => {
    const entry = picked;
    if (!entry) {
      return selection
        ? [
            { label: 'Copy selection', icon: CopyIcon, onSelect: () => void copyText(selection) },
            ...listItems,
          ]
        : listItems;
    }
    return [
      {
        label: 'View details',
        icon: Eye,
        onSelect: () => {
          open(entry);
          void goto(`/logs/${entry.seq}`);
        },
      },
      ...copyItems(entry, selection).map((item, i) => ({ ...item, separatorBefore: i === 0 })),
      ...filterItems(entry, apply),
      ...(filtered ? [{ label: 'Reset filters', onSelect: resetFilters }] : []),
      {
        label: logTail.paused ? 'Resume' : 'Pause',
        icon: logTail.paused ? Play : Pause,
        separatorBefore: true,
        onSelect: () => (logTail.paused = !logTail.paused),
      },
      { label: 'Clear lines above', icon: Eraser, onSelect: () => (logTail.clearedAt = entry.seq) },
    ];
  });
</script>

<div class="flex h-full w-full flex-col">
  <div class="flex flex-wrap items-center gap-2 border-b px-3 py-1.5">
    <div class="relative min-w-[200px] flex-1">
      <Search
        class="absolute top-1/2 left-2 h-4 w-4 -translate-y-1/2 transform text-muted-foreground"
      />
      <Input
        placeholder="Search logs..."
        aria-label="Search logs"
        bind:value={() => logTail.filter.search, (search) => apply({ search: String(search) })}
        class="h-8 pl-8"
      />
    </div>
    <!-- Clicking the active chip deselects it in bits-ui; that reads as "All". -->
    <ToggleGroup
      type="single"
      bind:value={
        () => logTail.filter.minLevel,
        (v: string) => apply({ minLevel: (v || 'all') as LogFilter['minLevel'] })
      }
      variant="outline"
      size="sm"
      aria-label="Filter by level"
    >
      {#each LEVELS as level (level.value)}
        <ToggleGroupItem value={level.value}>{level.label}</ToggleGroupItem>
      {/each}
    </ToggleGroup>
    <Select
      bind:value={() => logTail.filter.source, (v) => apply({ source: v as LogFilter['source'] })}
      options={SOURCES}
      aria-label="Filter by source"
      class="w-[140px]"
    />
    <Select
      bind:value={() => logTail.filter.context, (v) => apply({ context: v ?? 'all' })}
      options={contextOptions}
      aria-label="Filter by context"
      class="w-[160px]"
    />
    <div class="flex items-center gap-2 text-sm">
      <Checkbox bind:checked={logTail.autoScroll} id="log-auto-scroll" />
      <Label for="log-auto-scroll">Auto-scroll</Label>
    </div>
    <span class="text-sm whitespace-nowrap text-muted-foreground">
      Showing {matched.length} of {inView.length}
    </span>
    {#if filtered}
      <Button variant="link" size="sm" class="h-auto p-0" onclick={resetFilters}>
        Reset filters
      </Button>
    {/if}
    {#if logTail.dropped > 0}
      <Badge variant="secondary" title="Older lines are in the log file only">
        {logTail.dropped} older not shown
      </Badge>
    {/if}
    <div class="ml-auto flex items-center gap-1">
      <Button variant="outline" size="sm" onclick={() => (logTail.paused = !logTail.paused)}>
        {#if logTail.paused}
          <Play class="mr-1 h-3 w-3" />Resume
        {:else}
          <Pause class="mr-1 h-3 w-3" />Pause
        {/if}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={!matched.length}
        onclick={copyShown}
        aria-label="Copy shown lines"
        title="Copy shown lines"
      >
        <CopyIcon class="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={!matched.length}
        onclick={exportShown}
        aria-label="Export shown lines"
        title="Export shown lines"
      >
        <Download class="h-4 w-4" />
      </Button>
      {#if logTail.clearedAt > 0}
        <Button variant="ghost" size="sm" onclick={() => (logTail.clearedAt = 0)}>
          Show cleared
        </Button>
      {:else}
        <Button
          variant="ghost"
          size="sm"
          disabled={!inView.length}
          onclick={() => logTail.clearView()}
          aria-label="Clear view"
          title="Clear view (the log file is kept)"
        >
          <Eraser class="h-4 w-4" />
        </Button>
      {/if}
    </div>
  </div>

  {#if logTail.error}
    <div class="border-b bg-destructive/10 px-3 py-1.5 text-sm text-destructive" role="alert">
      {logTail.error}
    </div>
  {/if}

  <ContextMenuList items={menuItems} class="w-64">
    {#snippet trigger(props)}
      <div {...props} class="relative min-h-0 flex-1" use:watchUser oncontextmenucapture={pick}>
        <ScrollArea class="h-full" bind:viewportRef={scroller}>
          {#if drawn.length === 0}
            <div class="py-8 text-center text-muted-foreground">
              {#if !logTail.loaded}
                Loading logs…
              {:else if inView.length}
                No lines match these filters.
              {:else}
                No log lines yet.
              {/if}
            </div>
          {:else}
            {#if matched.length > drawn.length}
              <div class="px-3 py-1 text-xs text-muted-foreground">
                Newest {drawn.length} of {matched.length} matches. Export or copy to get them all.
              </div>
            {/if}
            {#each drawn as entry (entry.seq)}
              <LogRow {entry} current={entry.seq === logTail.lastOpened} onOpen={open} />
            {/each}
          {/if}
        </ScrollArea>
        {#if !isAtBottom}
          <Button
            variant="secondary"
            size="sm"
            class="absolute right-3 bottom-3 shadow-md"
            aria-label="Scroll to bottom"
            onclick={() => {
              logTail.autoScroll = true;
              scrollToBottom();
            }}
          >
            <ArrowDown class="mr-1 h-3 w-3" />
            Scroll to bottom
          </Button>
        {/if}
      </div>
    {/snippet}
  </ContextMenuList>

  {#if logTail.file}
    <div class="flex items-center gap-2 border-t px-3 py-1 text-xs text-muted-foreground">
      <span class="shrink-0">Log file</span>
      <span class="min-w-0 truncate font-mono" title={logTail.file}>{logTail.file}</span>
      <Button
        variant="ghost"
        size="sm"
        class="h-6 shrink-0 px-2"
        onclick={() => void copyText(logTail.file ?? '', 'Copied the log file path')}
        aria-label="Copy log file path"
        title="Copy log file path"
      >
        <CopyIcon class="h-3 w-3" />
      </Button>
    </div>
  {/if}
</div>
