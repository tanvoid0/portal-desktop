<script lang="ts">
  import { Progress } from '$lib/components/ui/progress';
  import { restore } from '../state/restore.svelte';
  import { formatBytes } from '../utils/syncVerdict';

  /** One bar across all three steps; downloading is the only one with a known size. */
  const view = $derived.by(() => {
    const p = restore.progress;
    if (!p) return null;
    if (p.stage === 'connecting') {
      return { value: 5, label: 'Step 1 of 3: finding the backup on the server' };
    }
    if (p.stage === 'downloading') {
      return {
        value: 10 + 70 * Math.min(1, p.done / Math.max(1, p.total)),
        label: `Step 2 of 3: downloading, ${formatBytes(p.done)} of ${formatBytes(p.total)}`,
      };
    }
    return { value: 90, label: 'Step 3 of 3: decrypting and checking the data' };
  });
</script>

{#if view}
  <div class="space-y-1.5" role="status">
    <p class="text-sm">{view.label}</p>
    <Progress
      value={view.value}
      aria-label="Restore progress"
      indicatorClass={restore.progress?.stage === 'downloading' ? '' : 'animate-pulse'}
    />
  </div>
{/if}
