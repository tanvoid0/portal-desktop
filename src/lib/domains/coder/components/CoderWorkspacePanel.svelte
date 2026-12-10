<script lang="ts">
  import { useCoderWorkspace } from '../state/coderWorkspaceStore.svelte.js';
  import CoderPaneTabs from './CoderPaneTabs.svelte';
  import CoderTerminalPanel from './CoderTerminalPanel.svelte';
  import CoderFileExplorer from './CoderFileExplorer.svelte';
  import CoderFilePreview from './CoderFilePreview.svelte';
  import CoderBrowserPanel from './CoderBrowserPanel.svelte';
  import ChangesPanel from './ChangesPanel.svelte';
  import GitChangesPanel from './GitChangesPanel.svelte';
  import type { FileChange } from '../types.js';

  interface Props {
    threadId: string | null;
    workspaceRoot: string;
    changes: FileChange[];
    onRefreshChanges: () => void;
    onCommit?: () => void;
  }

  let { threadId, workspaceRoot, changes, onRefreshChanges, onCommit }: Props = $props();
  const coderWorkspaceStore = useCoderWorkspace();

  const panel = $derived(coderWorkspaceStore.activePanel);
  const activeTab = $derived(
    coderWorkspaceStore.openTabs.find((t) => t.id === coderWorkspaceStore.activeTabId)
  );

  const target = $derived({ threadId, workspaceRoot });
</script>

<div
  class="divider-edge-l flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
>
  <CoderPaneTabs {target} />

  <div class="min-h-0 flex-1">
    {#if panel === 'terminal' && threadId && workspaceRoot}
      <CoderTerminalPanel
        {threadId}
        {workspaceRoot}
        activeTerminalId={coderWorkspaceStore.activeTerminalId()}
      />
    {:else if panel === 'files' && workspaceRoot}
      <CoderFileExplorer {workspaceRoot} />
    {:else if panel === 'file' && workspaceRoot && activeTab?.filePath}
      <CoderFilePreview {workspaceRoot} filePath={activeTab.filePath} />
    {:else if panel === 'browser'}
      <CoderBrowserPanel />
    {:else if panel === 'changes'}
      <div class="h-full overflow-auto p-4">
        <ChangesPanel {changes} onRefresh={onRefreshChanges} />
      </div>
    {:else if panel === 'git-changes' && workspaceRoot}
      <div class="h-full overflow-auto p-4">
        <GitChangesPanel {threadId} {workspaceRoot} {onCommit} />
      </div>
    {/if}
  </div>
</div>
