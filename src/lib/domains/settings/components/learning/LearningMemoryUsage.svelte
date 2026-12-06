<!-- Learning memory usage card: stats, pending cleanup and refresh. -->
<script lang="ts">
  import { Label } from '$lib/components/ui/label';
  import { Separator } from '$lib/components/ui/separator';
  import { Button } from '$lib/components/ui/button';
  import type { MemoryStats, CleanupPreview } from '$lib/domains/learning';
  import Database from '~icons/fa6-solid/database';
  import Trash2 from '~icons/fa6-solid/trash';
  import RefreshCw from '~icons/fa6-solid/rotate';
  import SettingsSection from '../shared/SettingsSection.svelte';
  import { formatNumber } from './format';

  interface Props {
    memoryStats: MemoryStats | null;
    cleanupPreview: CleanupPreview | null;
    isLoading: boolean;
    isRefreshing: boolean;
    onCleanup: () => void;
    onRefresh: () => void;
    onForgetAll: () => void;
  }

  const {
    memoryStats,
    cleanupPreview,
    isLoading,
    isRefreshing,
    onCleanup,
    onRefresh,
    onForgetAll,
  }: Props = $props();
</script>

<SettingsSection
  title="Stored data"
  description="How much Portal has stored, and what can be cleaned up"
  icon={Database}
>
  {#if memoryStats}
    <div class="grid grid-cols-2 gap-4">
      <div>
        <Label class="text-sm text-muted-foreground">Activity entries</Label>
        <div class="mt-1 text-2xl font-bold">
          {formatNumber(memoryStats.total_events)}
        </div>
        <div class="text-xs text-muted-foreground">
          Kept for {memoryStats.events_retention_days} days
        </div>
      </div>
      <div>
        <Label class="text-sm text-muted-foreground">Things learned</Label>
        <div class="mt-1 text-2xl font-bold">
          {formatNumber(memoryStats.total_patterns)}
        </div>
        <div class="text-xs text-muted-foreground">
          Up to {formatNumber(memoryStats.max_patterns_per_type)} of each kind
        </div>
      </div>
    </div>

    {#if cleanupPreview}
      <Separator />
      <div class="space-y-2">
        <Label class="text-sm">Ready to clean up</Label>
        <div class="flex items-center justify-between text-sm">
          <span class="text-muted-foreground">
            {cleanupPreview.events_to_delete} activity entries and {cleanupPreview.patterns_to_delete}
            learned items are old or rarely useful
          </span>
          <Button
            variant="outline"
            size="sm"
            onclick={onCleanup}
            disabled={isRefreshing ||
              (cleanupPreview.events_to_delete === 0 && cleanupPreview.patterns_to_delete === 0)}
          >
            <Trash2 class="mr-2 h-4 w-4" />
            Clean Up
          </Button>
        </div>
      </div>
    {/if}

    <Separator />

    <div class="flex justify-end">
      <Button variant="ghost" size="sm" onclick={onRefresh} disabled={isRefreshing}>
        <RefreshCw class="mr-2 h-4 w-4 {isRefreshing ? 'animate-spin' : ''}" />
        Refresh Stats
      </Button>
    </div>
  {:else}
    <div class="py-8 text-center text-muted-foreground">
      {#if isLoading}
        Loading statistics...
      {:else}
        Failed to load statistics
      {/if}
    </div>
  {/if}

  <!-- Outside the stats block: erasing must stay possible when the counts do not load. -->
  <Separator />
  <div class="flex flex-wrap items-center justify-between gap-3 text-sm">
    <span class="min-w-0 flex-1 text-muted-foreground">
      Delete everything Portal learned and the activity history, including protected items. Your
      settings stay.
    </span>
    <Button variant="destructive" size="sm" onclick={onForgetAll} disabled={isRefreshing}>
      <Trash2 class="mr-2 h-4 w-4" />
      Forget everything
    </Button>
  </div>
</SettingsSection>
