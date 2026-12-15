<script lang="ts">
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import ChevronDown from '~icons/fa6-solid/chevron-down';
  import { cn } from '$lib/utils.js';
  import { AGENT_MODES, autoModeSubtitle, getAgentModeConfig } from '../config/agentModes.js';
  import type { CoderAgentMode } from '../types.js';
  import { AGENT_MODE_ICONS } from '../utils/optionIcons.js';
  import MenuOption from './MenuOption.svelte';

  interface Props {
    mode: CoderAgentMode;
    onModeChange: (mode: CoderAgentMode) => void;
    effectiveMode?: CoderAgentMode | null;
    disabled?: boolean;
  }

  let { mode, onModeChange, effectiveMode = null, disabled = false }: Props = $props();

  const config = $derived(getAgentModeConfig(mode));
  const autoSubtitle = $derived(autoModeSubtitle(effectiveMode));
</script>

<DropdownMenu.Root>
  <!-- The "Mode" word keeps this chip apart from the permission chip, which can also read "Auto". -->
  <DropdownMenu.Trigger
    {disabled}
    title="Agent mode: {config.label}, {config.hint}. Shift+Tab cycles the modes."
    aria-label="Mode: {config.label}"
    class={cn(
      'inline-flex h-7 max-w-[11rem] items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors',
      config.pillClass,
      disabled && 'pointer-events-none opacity-50'
    )}
  >
    <span class={cn('h-1.5 w-1.5 shrink-0 rounded-full', config.dotClass)}></span>
    <span class="shrink-0 opacity-60">Mode</span>
    <span class="truncate">
      {config.label}{#if autoSubtitle}<span class="opacity-60"> · {autoSubtitle}</span>{/if}
    </span>
    <ChevronDown class="h-3 w-3 shrink-0 opacity-60" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-72 p-1">
    <DropdownMenu.RadioGroup value={mode} onValueChange={(v) => onModeChange(v as CoderAgentMode)}>
      {#each AGENT_MODES as m (m.value)}
        <DropdownMenu.RadioItem
          value={m.value}
          indicator="none"
          class={cn('items-start gap-2.5 rounded-md px-2 py-2', m.itemClass)}
        >
          {#snippet children({ checked })}
            <MenuOption icon={AGENT_MODE_ICONS[m.value]} label={m.label} hint={m.hint} {checked} />
          {/snippet}
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
  </DropdownMenu.Content>
</DropdownMenu.Root>
