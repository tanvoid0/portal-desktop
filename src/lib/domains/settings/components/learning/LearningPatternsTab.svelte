<!-- What Portal has learned, as readable rows with search, a kind filter, a protect switch and Forget this. -->
<script lang="ts">
  import { Card } from '$lib/components/ui/card';
  import { Input } from '$lib/components/ui/input';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Switch } from '$lib/components/ui/switch';
  import { Label } from '$lib/components/ui/label';
  import Select from '$lib/components/ui/select.svelte';
  import type { LearnedPattern } from '$lib/domains/learning';
  import Trash from '~icons/fa6-solid/trash';
  import TrendingUp from '~icons/fa6-solid/arrow-trend-up';
  import Clock from '~icons/fa6-solid/clock';
  import CheckCircle2 from '~icons/fa6-solid/circle-check';
  import XCircle from '~icons/fa6-solid/circle-xmark';
  import Search from '~icons/fa6-solid/magnifying-glass';
  import { formatDate } from './format';
  import {
    confidenceLabel,
    confidenceLevel,
    describePattern,
    kindLabel,
    patternGroup,
    timesSeen,
  } from './describe';
  import { PAGE_SIZE, filterPatternRows } from './list';
  import RawData from './RawData.svelte';
  import ShowMore from './ShowMore.svelte';

  interface Props {
    patterns: LearnedPattern[];
    onToggleImportant: (id: number, isImportant: boolean) => void;
    onForget: (id: number) => void;
  }

  const { patterns, onToggleImportant, onForget }: Props = $props();

  let kind = $state('all');
  let searchQuery = $state('');

  const rows = $derived(
    patterns.map((pattern) => ({
      pattern,
      group: patternGroup(pattern),
      view: describePattern(pattern),
    }))
  );

  // Only offer kinds that exist, so a filter never leads to an empty list by design.
  const kindOptions = $derived([
    { value: 'all', label: 'All kinds' },
    ...[...new Set(rows.map((r) => r.group))].map((t) => ({ value: t, label: kindLabel(t) })),
  ]);

  // Search and the kind filter run over every stored item; only the rows drawn are paged.
  const filteredRows = $derived(filterPatternRows(rows, kind, searchQuery));

  let shown = $state(PAGE_SIZE);
  const visibleRows = $derived(filteredRows.slice(0, shown));

  // A new search or kind starts again from the first page.
  $effect(() => {
    void kind;
    void searchQuery;
    shown = PAGE_SIZE;
  });
</script>

<div class="space-y-2">
  <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
    <div class="relative flex-1 sm:max-w-sm">
      <Search
        class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        bind:value={searchQuery}
        placeholder="Search what Portal learned..."
        aria-label="Search learned patterns"
        class="pl-9"
      />
    </div>
    <Select
      options={kindOptions}
      bind:value={kind}
      aria-label="Filter by kind"
      class="sm:w-52 sm:shrink-0"
    />
  </div>

  <div class="max-h-[600px] space-y-2 overflow-y-auto">
    {#each visibleRows as { pattern, view, group } (pattern.id)}
      <Card class="p-4">
        <div class="min-w-0 space-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{kindLabel(group)}</Badge>
          </div>
          <p class="text-sm font-medium break-words">{view.summary}</p>
          <p class="text-xs text-muted-foreground">
            {#if view.appliesTo}{view.appliesTo} &middot;
            {/if}
            {#if view.usedFor}
              Used for: {view.usedFor}
            {:else}
              Recorded only: not used for suggestions yet
            {/if}
          </p>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <div class="flex items-center gap-1">
              <TrendingUp class="h-3 w-3" />
              {timesSeen(pattern.frequency)}
            </div>
            <!-- Confidence is the kept-vs-changed share of suggestions. A row nothing reads
                   back is never suggested, so it stays at the 100% default: not worth showing. -->
            {#if view.usedFor}
              <div class="flex items-center gap-1">
                {#if confidenceLevel(pattern.success_rate) === 'low'}
                  <XCircle class="h-3 w-3 text-red-500" />
                {:else}
                  <CheckCircle2 class="h-3 w-3 text-green-500" />
                {/if}
                {confidenceLabel(pattern.success_rate)}
              </div>
            {/if}
            {#if pattern.last_used}
              <div class="flex items-center gap-1">
                <Clock class="h-3 w-3" />
                Last used {formatDate(pattern.last_used)}
              </div>
            {/if}
          </div>
          <RawData data={pattern.pattern_data} />
          <div class="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
            <div class="flex items-center gap-2">
              <Switch
                id="protect-{pattern.id}"
                bind:checked={
                  () => pattern.is_important === true, (on) => onToggleImportant(pattern.id, on)
                }
              />
              <Label for="protect-{pattern.id}" class="text-xs">Protect from cleanup</Label>
            </div>
            <Button
              variant="ghost"
              size="sm"
              class="text-destructive hover:text-destructive"
              onclick={() => onForget(pattern.id)}
              aria-label="Forget this: {view.summary}"
            >
              <Trash class="mr-2 h-3 w-3" />
              Forget this
            </Button>
          </div>
        </div>
      </Card>
    {/each}
  </div>

  <ShowMore
    visible={visibleRows.length}
    total={filteredRows.length}
    onMore={() => (shown += PAGE_SIZE)}
  />

  {#if filteredRows.length === 0 && patterns.length > 0}
    <div class="py-4 text-center text-sm text-muted-foreground">Nothing matches your search</div>
  {/if}
</div>
