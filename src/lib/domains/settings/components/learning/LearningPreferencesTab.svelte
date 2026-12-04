<!-- Stored preferences. Nothing writes these today, so the tab only shows when rows exist. -->
<script lang="ts">
  import { Card } from '$lib/components/ui/card';
  import { Badge } from '$lib/components/ui/badge';
  import type { UserPreference } from '$lib/domains/learning';
  import { formatDate } from './format';
  import RawData from './RawData.svelte';

  interface Props {
    preferences: UserPreference[];
  }

  let { preferences }: Props = $props();

  const label = (type: string) => {
    const words = type.replace(/_/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
</script>

<div class="max-h-[600px] space-y-2 overflow-y-auto">
  {#each preferences as pref (pref.id)}
    <Card class="p-3">
      <div class="min-w-0 space-y-1">
        <div class="flex flex-wrap items-center gap-2">
          <p class="text-sm font-medium">{label(pref.preference_type)}</p>
          <Badge variant="outline">{Math.round(pref.confidence * 100)}% confidence</Badge>
        </div>
        <div class="text-xs text-muted-foreground">Updated {formatDate(pref.updated_at)}</div>
        <RawData data={pref.preference_value} />
      </div>
    </Card>
  {/each}
</div>
