<!-- How much of a run the feed shows: every step, only the steps that need a look, or just the
     messages. Sits in the thread header, so it reads the one shared setting. -->
<script lang="ts">
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import Eye from '~icons/fa6-solid/eye';
  import EyeSlash from '~icons/fa6-solid/eye-slash';
  import { cn } from '$lib/utils.js';
  import { FEED_VERBOSITIES, isFeedVerbosity } from '../utils/feedBlocks.js';
  import { feedVerbosity } from '../state/feedVerbosity.svelte.js';
  import { FEED_VERBOSITY_ICONS } from '../utils/optionIcons.js';
  import MenuOption from './MenuOption.svelte';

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
  <DropdownMenu.Content align="end" class="w-72 p-1">
    <DropdownMenu.RadioGroup
      value={feedVerbosity.value}
      onValueChange={(v) => {
        if (isFeedVerbosity(v)) feedVerbosity.set(v);
      }}
    >
      {#each FEED_VERBOSITIES as v (v.value)}
        <DropdownMenu.RadioItem
          value={v.value}
          indicator="none"
          class="items-start gap-2.5 rounded-md px-2 py-2"
        >
          {#snippet children({ checked })}
            <MenuOption
              icon={FEED_VERBOSITY_ICONS[v.value]}
              label={v.label}
              hint={v.hint}
              {checked}
            />
          {/snippet}
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
  </DropdownMenu.Content>
</DropdownMenu.Root>
