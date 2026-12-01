<!-- One log line, as a link to its details. `data-seq` is how a right-click finds it. -->
<script lang="ts" module>
  const LEVEL_TEXT = {
    DEBUG: 'text-muted-foreground',
    INFO: 'text-sky-500',
    WARN: 'text-amber-500',
    ERROR: 'text-red-500',
  } as const;

  const LEVEL_ROW = {
    DEBUG: '',
    INFO: '',
    WARN: 'bg-amber-500/5',
    ERROR: 'bg-destructive/10',
  } as const;
</script>

<script lang="ts">
  import { Badge } from '$lib/components/ui/badge';
  import { cn } from '$lib/utils';
  import { formatClock } from '../utils/logLines';
  import type { LogRecord } from '../types';

  interface Props {
    entry: LogRecord;
    /** The line being looked at. */
    current?: boolean;
    onOpen?: (entry: LogRecord) => void;
  }

  let { entry, current = false, onOpen = () => {} }: Props = $props();

  function open(event: MouseEvent) {
    // Dragging out a selection ends in a click: keep the selection, stay here.
    if (window.getSelection()?.toString()) {
      event.preventDefault();
      return;
    }
    onOpen(entry);
  }
</script>

<a
  href="/logs/{entry.seq}"
  data-seq={entry.seq}
  draggable="false"
  aria-current={current ? 'true' : undefined}
  onclick={open}
  class={cn(
    'flex items-baseline gap-2 px-3 py-0.5 font-mono text-xs leading-5 select-text hover:bg-muted/50',
    LEVEL_ROW[entry.level],
    current && 'bg-accent ring-1 ring-ring ring-inset'
  )}
>
  <span
    class={cn('w-3 shrink-0 text-center font-bold', LEVEL_TEXT[entry.level])}
    title={entry.level}
  >
    <span aria-hidden="true">{entry.level[0]}</span>
    <span class="sr-only">{entry.level}</span>
  </span>
  <span class="shrink-0 text-muted-foreground" title={entry.ts}>{formatClock(entry.ts)}</span>
  <Badge variant="outline" class="px-1 py-0 text-xs">{entry.source}</Badge>
  {#if entry.context}
    <Badge variant="outline" class="max-w-40 truncate px-1 py-0 text-xs">{entry.context}</Badge>
  {/if}
  <span class="min-w-0 flex-1 break-words whitespace-pre-wrap">{entry.message}</span>
</a>
