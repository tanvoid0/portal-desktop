<!-- Footer of a paged list: how many rows are showing, and a button for the next page. -->
<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { PAGE_SIZE } from './list';

  interface Props {
    /** Rows on screen now. */
    visible: number;
    /** Rows in the list, however many are on screen. */
    total: number;
    onMore: () => void;
  }

  const { visible, total, onMore }: Props = $props();

  const next = $derived(Math.min(PAGE_SIZE, total - visible));
</script>

{#if total > PAGE_SIZE}
  <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
    <span>Showing {visible} of {total}</span>
    {#if visible < total}
      <Button variant="outline" size="sm" onclick={onMore}>Show {next} more</Button>
    {/if}
  </div>
{/if}
