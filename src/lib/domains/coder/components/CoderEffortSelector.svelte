<script lang="ts">
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import ChevronDown from '~icons/fa6-solid/chevron-down';
  import Gauge from '~icons/fa6-solid/gauge-high';
  import { cn } from '$lib/utils.js';
  import type { EffortOption } from '$lib/domains/agents/generated';

  interface Props {
    /** Null = the provider's default. */
    effort: string | null;
    /** The provider's levels, from its capabilities; none = no picker. */
    options: EffortOption[];
    onEffortChange: (effort: string | null) => void;
    disabled?: boolean;
  }

  let { effort, options, onEffortChange, disabled = false }: Props = $props();

  // The menu needs a value for the null row; no provider has a level by this name.
  const DEFAULT = 'default';
  const label = $derived(
    effort ? (options.find((o) => o.id === effort)?.label ?? effort) : 'Effort'
  );
</script>

{#if options.length > 0}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger
      {disabled}
      title="How hard the model thinks before it answers"
      aria-label={`Effort: ${effort ? label : 'default'}`}
      class={cn(
        'inline-flex h-7 max-w-[8.5rem] items-center gap-1 rounded-full border border-border/80 bg-muted/40 px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground',
        disabled && 'pointer-events-none opacity-40'
      )}
    >
      <Gauge class="h-3 w-3 shrink-0" />
      <span class="truncate">{label}</span>
      <ChevronDown class="h-3 w-3 shrink-0 opacity-60" />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" class="w-44 p-1">
      <DropdownMenu.RadioGroup
        value={effort ?? DEFAULT}
        onValueChange={(v) => onEffortChange(v === DEFAULT ? null : v)}
      >
        <DropdownMenu.RadioItem value={DEFAULT} class="rounded-md py-1.5 text-xs">
          Default
        </DropdownMenu.RadioItem>
        {#each options as o (o.id)}
          <DropdownMenu.RadioItem value={o.id} class="rounded-md py-1.5 text-xs">
            {o.label}
          </DropdownMenu.RadioItem>
        {/each}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
