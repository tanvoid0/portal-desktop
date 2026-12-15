<!-- One log line in full, with the lines around it. -->
<script lang="ts" module>
  /** Lines shown either side of the one being looked at. */
  const AROUND = 8;
</script>

<script lang="ts">
  import { goto } from '$app/navigation';
  import { Button } from '$lib/components/ui/button';
  import { Card } from '$lib/components/ui/card';
  import { PageContainer, PageEmpty, PageHeader, PageLoading } from '$lib/components/shell';
  import ContextMenuList from '$lib/components/menu/ContextMenuList.svelte';
  import type { MenuItem } from '$lib/components/menu/types';
  import { copyText } from '$lib/domains/shared/utils/clipboard';
  import { formatDateTime } from '$lib/domains/shared/utils/dateTime';
  import ArrowLeft from '~icons/fa6-solid/arrow-left';
  import ChevronUp from '~icons/fa6-solid/chevron-up';
  import ChevronDown from '~icons/fa6-solid/chevron-down';
  import CopyIcon from '~icons/fa6-solid/copy';
  import ListIcon from '~icons/fa6-solid/list';
  import LogRow from './LogRow.svelte';
  import { logTail } from '../state/logTail.svelte';
  import { formatLogLine, splitMessage, type LogFilter } from '../utils/logLines';
  import { copyItems, filterItems } from '../utils/logMenu';

  interface Props {
    seq: number;
  }

  let { seq }: Props = $props();

  let selection = $state('');

  $effect(() => logTail.watch());

  const index = $derived(logTail.entries.findIndex((e) => e.seq === seq));
  const entry = $derived(index >= 0 ? logTail.entries[index] : null);
  const previous = $derived(index > 0 ? logTail.entries[index - 1] : null);
  const next = $derived(index >= 0 ? (logTail.entries[index + 1] ?? null) : null);
  const around = $derived(
    index >= 0 ? logTail.entries.slice(Math.max(index - AROUND, 0), index + AROUND + 1) : []
  );
  const parts = $derived(entry ? splitMessage(entry.message) : null);

  $effect(() => {
    if (entry) logTail.lastOpened = entry.seq;
  });

  /** Back to the list, showing this line among all the others. */
  function showInList() {
    logTail.reveal(seq);
    void goto('/logs');
  }

  /** Back to the list, filtered to lines like this one. */
  function showLike(patch: Partial<LogFilter>) {
    logTail.reveal(seq);
    logTail.filter = { ...logTail.filter, ...patch };
    void goto('/logs');
  }

  const menuItems = $derived<MenuItem[]>(
    entry
      ? [
          ...copyItems(entry, selection),
          ...filterItems(entry, showLike),
          { label: 'Show in list', icon: ListIcon, separatorBefore: true, onSelect: showInList },
          { label: 'Back to logs', icon: ArrowLeft, onSelect: () => void goto('/logs') },
        ]
      : []
  );

  const readSelection = () => (selection = window.getSelection()?.toString() ?? '');
</script>

{#snippet block(title: string, body: string)}
  <Card class="gap-0 overflow-hidden py-0">
    <div class="flex items-center justify-between border-b px-3 py-1.5">
      <h2 class="text-sm font-medium">{title}</h2>
      <Button
        variant="ghost"
        size="sm"
        class="h-7 px-2"
        onclick={() => void copyText(body)}
        aria-label="Copy {title.toLowerCase()}"
        title="Copy {title.toLowerCase()}"
      >
        <CopyIcon class="h-3.5 w-3.5" />
      </Button>
    </div>
    <pre
      class="max-h-96 overflow-auto p-3 font-mono text-xs break-words whitespace-pre-wrap">{body}</pre>
  </Card>
{/snippet}

<ContextMenuList items={menuItems} class="w-64">
  {#snippet trigger(props)}
    <div {...props} class="h-full min-h-0 overflow-auto py-3" oncontextmenucapture={readSelection}>
      <PageContainer class="flex flex-col gap-3">
        <PageHeader
          title="Log line"
          badge={entry?.level}
          badgeVariant={entry?.level === 'ERROR' ? 'destructive' : 'secondary'}
        >
          {#snippet actions()}
            <Button variant="outline" size="sm" href="/logs">
              <ArrowLeft class="mr-1 h-3 w-3" />Logs
            </Button>
            {#if entry}
              <Button
                variant="ghost"
                size="sm"
                disabled={!previous}
                onclick={() => previous && void goto(`/logs/${previous.seq}`)}
                aria-label="Previous line"
                title="Previous line"
              >
                <ChevronUp class="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!next}
                onclick={() => next && void goto(`/logs/${next.seq}`)}
                aria-label="Next line"
                title="Next line"
              >
                <ChevronDown class="h-4 w-4" />
              </Button>
              <Button variant="outline" size="sm" onclick={showInList}>
                <ListIcon class="mr-1 h-3 w-3" />Show in list
              </Button>
              <Button size="sm" onclick={() => void copyText(formatLogLine(entry))}>
                <CopyIcon class="mr-1 h-3 w-3" />Copy line
              </Button>
            {/if}
          {/snippet}
        </PageHeader>

        {#if entry && parts}
          <Card class="py-3">
            <dl
              class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-3 text-sm sm:grid-cols-[auto_1fr_auto_1fr]"
            >
              <dt class="text-muted-foreground">Time</dt>
              <dd>{formatDateTime(entry.ts, { seconds: true })}</dd>
              <dt class="text-muted-foreground">UTC</dt>
              <dd class="font-mono text-xs break-all">{entry.ts}</dd>
              <dt class="text-muted-foreground">Source</dt>
              <dd>{entry.source}</dd>
              <dt class="text-muted-foreground">Context</dt>
              <dd class="break-all">{entry.context ?? '—'}</dd>
              <dt class="text-muted-foreground">Level</dt>
              <dd>{entry.level}</dd>
              <dt class="text-muted-foreground">Line</dt>
              <dd>#{entry.seq} of this run</dd>
            </dl>
          </Card>

          {@render block('Message', parts.text)}
          {#if parts.data}
            {@render block('Data', parts.data)}
          {/if}
          {#if parts.stack}
            {@render block('Stack trace', parts.stack)}
          {/if}

          <Card class="gap-0 overflow-hidden py-0">
            <h2 class="border-b px-3 py-2 text-sm font-medium">Around this line</h2>
            <!-- No scroller of its own: a short list inside the page's. -->
            <div class="py-1">
              {#each around as other (other.seq)}
                <LogRow entry={other} current={other.seq === seq} />
              {/each}
            </div>
          </Card>
        {:else if !logTail.loaded}
          <PageLoading />
        {:else}
          <PageEmpty
            title="Line not available"
            description={logTail.error ??
              'The app no longer holds this line in memory. It may still be in the log file.'}
          />
        {/if}
      </PageContainer>
    </div>
  {/snippet}
</ContextMenuList>
