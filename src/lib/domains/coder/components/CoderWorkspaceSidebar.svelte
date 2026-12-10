<!-- The session sidebar, after Claude Code's: where the session runs (folder, branch), the pane
     picker with its keys, how full the context window is, what changed, and the terminals. A block
     shows only what its host can tell it: the context meter needs a host that reports usage, the
     agent's own changes a provider that keeps a change feed. -->
<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import GitBranch from '~icons/fa6-solid/code-branch';
  import TerminalIcon from '~icons/fa6-solid/terminal';
  import Plus from '~icons/fa6-solid/plus';
  import Bot from '~icons/fa6-solid/robot';
  import { Button } from '$lib/components/ui/button';
  import { cn } from '$lib/utils.js';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { logger } from '$lib/domains/shared/services/logger';
  import type { ContextUsage, LlmUsage } from '$lib/domains/ai/types/index.js';
  import { useCoderWorkspace } from '../state/coderWorkspaceStore.svelte.js';
  import { coderTerminalStore } from '../state/coderTerminalStore.svelte.js';
  import { coderSession } from '../state/coderSession.svelte.js';
  import { coderService } from '../services/coderService.js';
  import { openPane } from '../services/openPane.js';
  import { shortcutLabel, withShortcut } from '../utils/coderShortcuts.js';
  import { PANES, isPaneActive, paneBlockedReason } from '../utils/panes.js';
  import { PANE_ICONS } from '../utils/paneIcons.js';
  import type { GitDiffStats } from '../types.js';
  import CoderSidebarSection from './CoderSidebarSection.svelte';
  import CoderContextMeter from './CoderContextMeter.svelte';

  interface Props {
    threadId: string | null;
    workspaceRoot: string;
    workspaceName: string;
    /** The host's own reading. Left out, the sidebar reads the folder's git status itself. */
    gitStats?: GitDiffStats | null;
    pendingChangeCount?: number;
    /** Hide the "Agent changes" entry for hosts with no coder change feed. */
    agentChanges?: boolean;
    contextUsage?: ContextUsage | null;
    llmUsage?: LlmUsage | null;
    /** Opens the commit dialog; the Commit button shows only with this and changes to commit. */
    onCommit?: () => void;
  }

  let {
    threadId,
    workspaceRoot,
    workspaceName,
    gitStats,
    pendingChangeCount = 0,
    agentChanges = true,
    contextUsage = null,
    llmUsage = null,
    onCommit,
  }: Props = $props();
  const store = useCoderWorkspace();

  const FolderIcon = PANE_ICONS.files;
  const ChangesIcon = PANE_ICONS.changes;

  const target = $derived({ threadId, workspaceRoot });
  const hasFolder = $derived(workspaceRoot.trim() !== '');

  const statsQuery = createQuery(() => ({
    queryKey: queryKeys.coder.gitStats(workspaceRoot),
    queryFn: async () => {
      try {
        return await coderService.getGitDiffStats(workspaceRoot);
      } catch (e) {
        logger.warn('Git status for the session sidebar failed', { error: e, workspaceRoot });
        throw e;
      }
    },
    enabled: gitStats === undefined && hasFolder,
    // The agent edits files while the sidebar is open; the numbers follow it. A folder the daemon
    // refuses (not a registered project) will not change its mind: say so once, retry on focus.
    refetchInterval: (query: { state: { status: string } }) =>
      query.state.status === 'error' ? false : 10_000,
    retry: false,
  }));
  const stats = $derived(gitStats === undefined ? (statsQuery.data ?? null) : gitStats);
  const statsError = $derived(
    gitStats === undefined && statsQuery.error
      ? getErrorMessage(statsQuery.error, 'The request failed')
      : null
  );

  const terminalTabs = $derived.by(() => {
    if (!threadId) return [];
    coderTerminalStore.revision;
    return coderTerminalStore.tabsFor(threadId);
  });

  function createTerminal() {
    if (!threadId || !workspaceRoot) return;
    const tab = coderTerminalStore.createTab(threadId, {
      workspaceRoot,
      createdBy: 'user',
      kind: 'interactive',
    });
    store.openTerminal(threadId, tab.id, tab.label);
  }

  function openTerminalTab(terminalId: string, label: string) {
    if (!threadId) return;
    coderTerminalStore.setActive(threadId, terminalId);
    store.openTerminal(threadId, terminalId, label);
  }

  function openAgentChanges() {
    store.openChanges();
    if (threadId) coderSession.refreshChanges(threadId);
  }

  const rowClass = (active: boolean, dim = false) =>
    cn(
      'h-7 w-full justify-start gap-1.5 rounded px-2 text-xs',
      active
        ? 'bg-muted text-foreground'
        : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
      dim && 'opacity-60'
    );
</script>

<div class="flex h-full min-h-0 w-full flex-col overflow-y-auto text-sm">
  <CoderSidebarSection title="Environment">
    {#if hasFolder}
      <Button
        type="button"
        variant="ghost"
        class={rowClass(false)}
        title="Browse this folder"
        onclick={() => openPane(store, 'files', target)}
      >
        <FolderIcon class="h-3.5 w-3.5 shrink-0" />
        <span class="flex-1 truncate text-left font-medium text-foreground">
          {workspaceName || workspaceRoot}
        </span>
      </Button>
      <p class="truncate px-2 text-xs text-muted-foreground" title={workspaceRoot}>
        {workspaceRoot}
      </p>
      {#if stats?.branch}
        <Button
          type="button"
          variant="ghost"
          class={rowClass(false)}
          title="Branch {stats.branch}: show its changes"
          onclick={() => openPane(store, 'changes', target)}
        >
          <GitBranch class="h-3.5 w-3.5 shrink-0" />
          <span class="flex-1 truncate text-left">{stats.branch}</span>
        </Button>
      {:else if stats && !stats.isRepo}
        <p class="px-2 text-xs text-muted-foreground">Not a git repository.</p>
      {/if}
    {:else}
      <p class="px-2 text-xs text-muted-foreground">No project selected.</p>
    {/if}
  </CoderSidebarSection>

  <CoderSidebarSection title="Panes">
    {#each PANES as pane (pane.id)}
      {@const Icon = PANE_ICONS[pane.id]}
      {@const blocked = paneBlockedReason(pane.id, target)}
      <Button
        type="button"
        variant="ghost"
        class={rowClass(isPaneActive(pane.id, store.activePanel), blocked !== null)}
        title={blocked ?? withShortcut(pane.label, pane.shortcut)}
        onclick={() => openPane(store, pane.id, target)}
      >
        <Icon class="h-3.5 w-3.5 shrink-0" />
        <span class="flex-1 truncate text-left">{pane.label}</span>
        <span class="font-mono text-[11px] text-muted-foreground/80">
          {shortcutLabel(pane.shortcut)}
        </span>
      </Button>
    {/each}
  </CoderSidebarSection>

  {#if contextUsage}
    <CoderSidebarSection title="Context">
      <CoderContextMeter usage={contextUsage} {llmUsage} />
    </CoderSidebarSection>
  {/if}

  {#if hasFolder}
    <CoderSidebarSection title="Changes">
      {#snippet action()}
        {#if stats?.hasChanges && onCommit}
          <Button
            type="button"
            size="sm"
            variant="outline"
            class="h-6 px-2 text-xs"
            onclick={onCommit}
          >
            Commit
          </Button>
        {/if}
      {/snippet}
      {#if stats?.isRepo}
        <Button
          type="button"
          variant="ghost"
          class={rowClass(store.activePanel === 'git-changes')}
          onclick={() => openPane(store, 'changes', target)}
        >
          <ChangesIcon class="h-3.5 w-3.5 shrink-0" />
          <span class="flex-1 truncate text-left">Git changes</span>
          {#if stats.hasChanges}
            <span class="font-mono text-[11px]">
              <span class="text-diff-add-foreground">+{stats.additions}</span>
              <span class="text-diff-del-foreground">−{stats.deletions}</span>
            </span>
          {:else}
            <span class="text-[11px]">none</span>
          {/if}
        </Button>
      {/if}
      {#if agentChanges}
        <Button
          type="button"
          variant="ghost"
          class={rowClass(store.activeTabId === 'changes')}
          onclick={openAgentChanges}
        >
          <Bot class="h-3.5 w-3.5 shrink-0" />
          <span class="flex-1 truncate text-left">Agent changes</span>
          {#if pendingChangeCount > 0}
            <span class="font-mono text-[11px] text-amber-600 dark:text-amber-400">
              {pendingChangeCount} pending
            </span>
          {/if}
        </Button>
      {/if}
      {#if statsError}
        <p class="px-2 text-xs break-words text-muted-foreground">
          Git status unavailable: {statsError}
        </p>
      {/if}
    </CoderSidebarSection>
  {/if}

  <CoderSidebarSection title="Terminals">
    {#snippet action()}
      {#if threadId}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          class="size-6 shrink-0 text-muted-foreground"
          title="New terminal"
          aria-label="New terminal"
          onclick={createTerminal}
        >
          <Plus class="h-3 w-3" />
        </Button>
      {/if}
    {/snippet}
    {#each terminalTabs as tab (tab.id)}
      <Button
        type="button"
        variant="ghost"
        class={rowClass(store.activeTerminalId() === tab.id)}
        onclick={() => openTerminalTab(tab.id, tab.label)}
      >
        {#if tab.running}
          <span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary"></span>
        {:else}
          <TerminalIcon class="h-3 w-3 shrink-0 opacity-50" />
        {/if}
        <span class="truncate">{tab.label}</span>
      </Button>
    {:else}
      <p class="px-2 py-1 text-xs text-muted-foreground">
        {threadId ? 'None open' : 'Start a session first'}
      </p>
    {/each}
  </CoderSidebarSection>
</div>
