<script lang="ts">
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import ChevronDown from '~icons/fa6-solid/chevron-down';
  import Shield from '~icons/fa6-solid/shield';
  import Zap from '~icons/fa6-solid/bolt';
  import { cn } from '$lib/utils.js';
  import { toast } from '$lib/utils/toast';
  import type { PermissionModeOption } from '$lib/domains/agents/generated';
  import { useShortcutRequests } from '../state/shortcutBus.svelte.js';
  import { withShortcut } from '../utils/coderShortcuts.js';

  interface Props {
    mode: string;
    /** The provider's modes, from its capabilities. */
    options: PermissionModeOption[];
    onModeChange: (mode: string) => void;
    disabled?: boolean;
    /** When true, permission has no effect (e.g. Ask agent mode). */
    inert?: boolean;
  }

  let { mode, options, onModeChange, disabled = false, inert = false }: Props = $props();

  let open = $state(false);

  // A mode the provider reports but doesn't list (a newer CLI's) shows under its own id.
  const current = $derived(options.find((o) => o.id === mode));
  const isDisabled = $derived(disabled || inert);

  useShortcutRequests('permission', () => {
    if (inert) toast.info('Permission mode does not apply in Ask mode.');
    else if (disabled) toast.info('The permission mode cannot be changed right now.');
    else open = true;
  });
</script>

<DropdownMenu.Root bind:open>
  <DropdownMenu.Trigger
    disabled={isDisabled}
    title={inert ? 'Not applicable in Ask mode' : withShortcut(current?.hint, 'permission')}
    aria-label={`Permission mode: ${current?.label ?? mode}`}
    class={cn(
      'inline-flex h-7 max-w-[8.5rem] items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors',
      current?.auto
        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
        : 'border-border/80 bg-muted/40 text-muted-foreground hover:text-foreground',
      isDisabled && 'pointer-events-none opacity-40'
    )}
  >
    {#if current?.auto}
      <Zap class="h-3 w-3 shrink-0" />
    {:else}
      <Shield class="h-3 w-3 shrink-0" />
    {/if}
    <span class="truncate">{current?.label ?? mode}</span>
    <ChevronDown class="h-3 w-3 shrink-0 opacity-60" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-56 p-1">
    <DropdownMenu.RadioGroup value={mode} onValueChange={onModeChange}>
      {#each options as o (o.id)}
        <DropdownMenu.RadioItem value={o.id} class="rounded-md py-1.5 text-xs">
          {#snippet children({ checked: _checked })}
            <span class="shrink-0 font-medium">{o.label}</span>
            <span class="ml-1 text-xs text-muted-foreground">{o.hint}</span>
          {/snippet}
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
  </DropdownMenu.Content>
</DropdownMenu.Root>
