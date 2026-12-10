<!-- The strip over the workspace panel: one tab for each open pane (Changes, Browser, a file, a
     terminal), a "+" that opens the pane picker, and the way back to the chat. -->
<script lang="ts">
  import MessageSquare from '~icons/fa6-solid/message';
  import X from '~icons/fa6-solid/xmark';
  import { Button } from '$lib/components/ui/button';
  import { cn } from '$lib/utils.js';
  import { useCoderWorkspace } from '../state/coderWorkspaceStore.svelte.js';
  import { PANEL_ICONS } from '../utils/paneIcons.js';
  import type { PaneTarget } from '../utils/panes.js';
  import CoderPaneMenu from './CoderPaneMenu.svelte';

  interface Props {
    target: PaneTarget;
  }

  let { target }: Props = $props();
  const store = useCoderWorkspace();
</script>

<div class="divider-edge-b divider-edge-full flex shrink-0 items-center gap-1 px-2 py-1.5">
  <div
    role="group"
    aria-label="Open panes"
    class="flex min-w-0 items-center gap-0.5 overflow-x-auto"
  >
    {#each store.openTabs as tab (tab.id)}
      {@const Icon = PANEL_ICONS[tab.panel]}
      {@const active = store.activeTabId === tab.id}
      <div
        class={cn(
          'flex shrink-0 items-center rounded-md',
          active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60'
        )}
      >
        <Button
          type="button"
          variant="ghost"
          class="h-7 max-w-44 gap-1.5 rounded-md px-2 text-xs hover:bg-transparent"
          aria-current={active ? 'true' : undefined}
          title={tab.filePath ?? tab.label}
          onclick={() => store.selectTab(tab.id)}
        >
          <Icon class="h-3 w-3 shrink-0" />
          <span class="truncate">{tab.label}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          class="size-6 shrink-0 rounded-md opacity-60 hover:bg-transparent hover:opacity-100"
          title={`Close ${tab.label}`}
          aria-label={`Close ${tab.label}`}
          onclick={() => store.closeTab(tab.id)}
        >
          <X class="h-3 w-3" />
        </Button>
      </div>
    {/each}
  </div>
  <CoderPaneMenu {target} />
  <div class="flex-1"></div>
  <Button
    size="sm"
    variant="ghost"
    class="h-7 shrink-0 gap-1 text-xs"
    title="Back to chat"
    onclick={() => store.openChat()}
  >
    <MessageSquare class="h-3.5 w-3.5" />
    Chat
  </Button>
</div>
