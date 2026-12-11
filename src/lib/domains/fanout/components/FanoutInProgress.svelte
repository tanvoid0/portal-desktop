<!-- The launcher's "Comparisons in progress": every fan-out with a copy still to decide on, each a
     link to its compare page. Nothing shows while there are none. -->
<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { Button } from '$lib/components/ui/button';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { fanoutListQuery } from '../queries/fanoutQueries';
  import { fanoutPath, modelCount, promptHeadline } from '../utils/fanout';

  const listQuery = createQuery(fanoutListQuery);
  const groups = $derived(listQuery.data ?? []);
</script>

{#if groups.length > 0}
  <section class="mt-4 space-y-1.5 px-4" aria-label="Comparisons in progress">
    <h2 class="text-xs font-medium text-muted-foreground">Comparisons in progress</h2>
    <ul class="space-y-1">
      {#each groups as group (group.id)}
        <li>
          <Button
            variant="ghost"
            size="sm"
            href={fanoutPath(group.id)}
            class="h-auto w-full justify-between gap-3 px-2 py-1.5"
          >
            <span class="min-w-0 truncate font-normal">{promptHeadline(group.prompt)}</span>
            <span class="shrink-0 text-xs font-normal text-muted-foreground">
              {modelCount(group)}
            </span>
          </Button>
        </li>
      {/each}
    </ul>
  </section>
{:else if listQuery.isError}
  <p class="mt-4 px-4 text-xs text-destructive" role="alert">
    Could not list the comparisons in progress: {getErrorMessage(
      listQuery.error,
      'The request failed.'
    )}
  </p>
{/if}
