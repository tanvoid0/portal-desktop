<!-- The "+" at the end of the pane strip: the four panes with their keys, like Claude Code's pane
     picker. A pane that cannot open yet stays in the list and says why under its name. -->
<script lang="ts">
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import Plus from '~icons/fa6-solid/plus';
  import { useCoderWorkspace } from '../state/coderWorkspaceStore.svelte.js';
  import { openPane } from '../services/openPane.js';
  import { shortcutLabel } from '../utils/coderShortcuts.js';
  import { PANES, paneBlockedReason, type PaneTarget } from '../utils/panes.js';
  import { PANE_ICONS } from '../utils/paneIcons.js';

  interface Props {
    target: PaneTarget;
  }

  let { target }: Props = $props();
  const store = useCoderWorkspace();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger
    title="Open a pane"
    aria-label="Open a pane"
    class="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
  >
    <Plus class="h-3.5 w-3.5" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="start" class="w-60 p-1">
    {#each PANES as pane (pane.id)}
      {@const Icon = PANE_ICONS[pane.id]}
      {@const blocked = paneBlockedReason(pane.id, target)}
      <DropdownMenu.Item
        disabled={!!blocked}
        class="gap-2.5 px-2 py-1.5"
        onSelect={() => openPane(store, pane.id, target)}
      >
        <Icon class="h-3.5 w-3.5" />
        <span class="flex min-w-0 flex-1 flex-col">
          <span>{pane.label}</span>
          {#if blocked}
            <span class="text-xs text-muted-foreground">{blocked}</span>
          {/if}
        </span>
        <DropdownMenu.Shortcut class="tracking-normal">
          {shortcutLabel(pane.shortcut)}
        </DropdownMenu.Shortcut>
      </DropdownMenu.Item>
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
