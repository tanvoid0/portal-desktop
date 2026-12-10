<!-- How much of a run the feed shows: every step, only the steps that need a look, or just the
     messages. Sits in the thread header, so it reads the one shared setting. -->
<script lang="ts">
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import Eye from '~icons/fa6-solid/eye';
  import EyeSlash from '~icons/fa6-solid/eye-slash';
  import { cn } from '$lib/utils.js';
  import { FEED_VERBOSITIES, isFeedVerbosity } from '../utils/feedBlocks.js';
  import { feedVerbosity } from '../state/feedVerbosity.svelte.js';

  const current = $derived(FEED_VERBOSITIES.find((v) => v.value === feedVerbosity.value));
  const filtered = $derived(feedVerbosity.value !== 'all');
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger
    title={`Feed detail: ${current?.label ?? 'All'}`}
    aria-label={`Feed detail: ${current?.label ?? 'All'}`}
    class={cn(
      'inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors',
      filtered
        ? 'border-primary/30 bg-primary/10 text-primary'
        : 'border-transparent text-muted-foreground hover:text-foreground'
    )}
  >
    {#if filtered}
      <EyeSlash class="h-3 w-3 shrink-0" />
      <span class="hidden truncate sm:inline">{current?.label}</span>
    {:else}
      <Eye class="h-3 w-3 shrink-0" />
    {/if}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-60 p-1">
    <DropdownMenu.RadioGroup
      value={feedVerbosity.value}
      onValueChange={(v) => {
        if (isFeedVerbosity(v)) feedVerbosity.set(v);
      }}
    >
      {#each FEED_VERBOSITIES as v (v.value)}
        <DropdownMenu.RadioItem value={v.value} class="rounded-md py-1.5 text-xs">
          {#snippet children({ checked: _checked })}
            <span class="shrink-0 font-medium">{v.label}</span>
            <span class="ml-1 text-xs text-muted-foreground">{v.hint}</span>
          {/snippet}
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
  </DropdownMenu.Content>
</DropdownMenu.Root>
