<script lang="ts">
  import { onMount } from 'svelte';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import CommandBlock from '../CommandBlock.svelte';
  import { commandBlockStore, type CapturedCommand } from '../../stores/commandBlockStore';

  interface Props {
    tabId: string;
    onRerun?: (command: string) => void;
    onExplain?: (block: CapturedCommand) => void;
    /** False for a shell without OSC 133 hooks (Command Prompt, WSL): it has no blocks to list. */
    integrated?: boolean;
  }

  let { tabId, onRerun, onExplain, integrated = true }: Props = $props();

  let blocks = $state<CapturedCommand[]>([]);

  onMount(() => {
    commandBlockStore.startShellIntegrationListener();
    return commandBlockStore.subscribeToBlocks(tabId, (next) => {
      blocks = next;
    });
  });

  function clearBlocks() {
    commandBlockStore.clearBlocks(tabId);
  }
</script>

<div class="flex h-full min-h-0 flex-col overflow-hidden">
  <div class="divider-edge-b divider-edge-full flex items-center justify-between p-2">
    <div class="flex items-center gap-2">
      <div class="text-sm font-semibold text-foreground">Command Blocks</div>
      <Badge variant="outline" class="text-xs text-muted-foreground">
        {blocks.length} total
      </Badge>
    </div>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      class="h-auto px-2 py-1 text-xs text-muted-foreground"
      onclick={clearBlocks}
      title="Clear command blocks"
    >
      Clear
    </Button>
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto p-2">
    {#if blocks.length === 0}
      <div class="py-6 text-center text-xs text-muted-foreground">
        {#if integrated}
          No structured commands yet. Run commands in the terminal or use the input bar below.
        {:else}
          Command blocks need shell integration, which this shell does not have. Commands still run
          in the terminal and from the input bar.
        {/if}
      </div>
    {:else}
      <div class="space-y-2">
        {#each blocks as block (block.id)}
          <CommandBlock {block} {onRerun} {onExplain} />
        {/each}
      </div>
    {/if}
  </div>
</div>
