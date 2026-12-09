<!-- Recent activity Portal noted, as readable rows. -->
<script lang="ts">
  import { Card } from '$lib/components/ui/card';
  import { Badge } from '$lib/components/ui/badge';
  import type { LearningEvent } from '$lib/domains/learning';
  import Clock from '~icons/fa6-solid/clock';
  import { formatDate } from './format';
  import { describeEvent } from './describe';
  import { PAGE_SIZE } from './list';
  import RawData from './RawData.svelte';
  import ShowMore from './ShowMore.svelte';

  interface Props {
    events: LearningEvent[];
  }

  let { events }: Props = $props();

  const OUTCOME_LABELS: Record<string, string> = {
    success: 'Worked',
    failure: 'Failed',
    ignored: 'Ignored',
  };

  // Every stored entry is loaded; only the rows drawn are paged.
  let shown = $state(PAGE_SIZE);
  const visibleEvents = $derived(events.slice(0, shown));
</script>

<div class="space-y-2">
  <div class="max-h-[600px] space-y-2 overflow-y-auto">
    {#each visibleEvents as event (event.id)}
      <Card class="p-3">
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <p class="min-w-0 text-sm font-medium break-words">{describeEvent(event).summary}</p>
            {#if event.outcome}
              <Badge variant={event.outcome === 'failure' ? 'destructive' : 'outline'}>
                {OUTCOME_LABELS[event.outcome] ?? event.outcome}
              </Badge>
            {/if}
          </div>
          <div class="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock class="h-3 w-3" />
            {formatDate(event.created_at)}
          </div>
          <RawData data={event.event_data} />
        </div>
      </Card>
    {/each}
  </div>

  <ShowMore
    visible={visibleEvents.length}
    total={events.length}
    onMore={() => (shown += PAGE_SIZE)}
  />
</div>
