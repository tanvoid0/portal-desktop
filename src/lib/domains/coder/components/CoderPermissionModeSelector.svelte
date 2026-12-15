<script lang="ts">
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import ChevronDown from '~icons/fa6-solid/chevron-down';
  import { cn } from '$lib/utils.js';
  import { toast } from '$lib/utils/toast';
  import type { PermissionModeOption } from '$lib/domains/agents/generated';
  import { useShortcutRequests } from '../state/shortcutBus.svelte.js';
  import { withShortcut } from '../utils/coderShortcuts.js';
  import { permissionModeIcon } from '../utils/optionIcons.js';
  import MenuOption from './MenuOption.svelte';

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
  const TriggerIcon = $derived(permissionModeIcon(mode, current?.auto));

  useShortcutRequests('permission', () => {
    if (inert) toast.info('Permission mode does not apply in Ask mode.');
    else if (disabled) toast.info('The permission mode cannot be changed right now.');
    else open = true;
  });
</script>

<DropdownMenu.Root bind:open>
  <DropdownMenu.Trigger
    disabled={isDisabled}
    title={inert
      ? 'Not applicable in Ask mode'
      : withShortcut(
          current ? `Permissions: ${current.label}, ${current.hint}` : 'Permissions',
          'permission'
        )}
    aria-label={`Permissions: ${current?.label ?? mode}`}
    class={cn(
      'inline-flex h-7 max-w-[12rem] items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors',
      current?.auto
        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
        : 'border-border/80 bg-muted/40 text-muted-foreground hover:text-foreground',
      isDisabled && 'pointer-events-none opacity-40'
    )}
  >
    <TriggerIcon class="h-3 w-3 shrink-0" />
    <!-- The word names what the chip sets; the agent-mode chip beside it can also read "Auto". -->
    <span class="shrink-0 opacity-60">Permissions</span>
    <span class="truncate">{current?.label ?? mode}</span>
    <ChevronDown class="h-3 w-3 shrink-0 opacity-60" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-72 p-1">
    <DropdownMenu.RadioGroup value={mode} onValueChange={onModeChange}>
      {#each options as o (o.id)}
        <DropdownMenu.RadioItem
          value={o.id}
          indicator="none"
          class="items-start gap-2.5 rounded-md px-2 py-2"
        >
          {#snippet children({ checked })}
            <MenuOption
              icon={permissionModeIcon(o.id, o.auto)}
              label={o.label}
              hint={o.hint}
              {checked}
            />
          {/snippet}
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
  </DropdownMenu.Content>
</DropdownMenu.Root>
