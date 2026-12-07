<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { projectTerminalHref } from '../navigation';
  import { terminalStore, terminalActions } from '../stores/terminalStore';
  import { commandBlockStore } from '../stores/commandBlockStore';
  import { defaultTerminalConfig } from '../config/defaultTerminalConfig';
  import {
    loadWidgetRailState,
    saveWidgetRailState,
    toggleWidget,
    type WidgetId,
    type WidgetRailState,
  } from '../stores/widgetRailStore';
  import TabContainer from './TabContainer.svelte';
  import TerminalSession from './core/TerminalSession.svelte';
  import CommandBlocksPanel from './widgets/CommandBlocksPanel.svelte';
  import AIAssistantPanel from './widgets/AIAssistantPanel.svelte';
  import NotesPanel from './widgets/NotesPanel.svelte';
  import SessionLauncher from './widgets/SessionLauncher.svelte';
  import CommandHistoryPanel from './widgets/CommandHistoryPanel.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import { Button } from '$lib/components/ui/button';
  import { ResizablePaneGroup, ResizablePane, ResizableHandle } from '$lib/components/ui/resizable';
  import { IsMobile } from '$lib/hooks/is-mobile.svelte.js';
  import Blocks from '~icons/fa6-solid/cubes';
  import Bot from '~icons/fa6-solid/robot';
  import StickyNote from '~icons/fa6-solid/note-sticky';
  import Rocket from '~icons/fa6-solid/rocket';
  import History from '~icons/fa6-solid/clock-rotate-left';
  import PanelRight from '~icons/fa6-solid/table-columns';
  import type { TerminalTab } from '../stores/terminalStore';
  import type { TerminalConfig } from '../types';
  import {
    resolveSessionSettings,
    shellSupportsIntegration,
  } from '../utils/resolveSessionSettings';
  import { TERMINAL_ICONS } from '../utils/shellIcons';

  interface Props {
    settings?: TerminalConfig;
    tabFilter?: (tab: TerminalTab) => boolean;
    showLauncher?: boolean;
    showHistory?: boolean;
    autoCreateTab?: boolean;
    /** Override tab creation (e.g. project-scoped tabs in ProjectTerminal). */
    onNewTab?: (shellCommand?: string) => string;
  }

  let {
    settings = defaultTerminalConfig,
    tabFilter = (tab) => !tab.resourceName && !tab.resourceId,
    showLauncher = true,
    showHistory = true,
    autoCreateTab = true,
    onNewTab: onNewTabOverride,
  }: Props = $props();

  let widgetRail = $state<WidgetRailState>(loadWidgetRailState());
  let deepLinkHandled = $state(false);
  // Side-by-side at 70/30 is too cramped on a phone-width window; stack the
  // widget rail below the terminal there instead.
  const isMobile = new IsMobile();

  const tabs = $derived($terminalStore.tabs.filter(tabFilter));
  const activeTabId = $derived($terminalStore.activeTabId);

  const widgetToggles: Array<{ id: WidgetId; label: string; icon: typeof Blocks }> = $derived([
    { id: 'blocks', label: 'Blocks', icon: Blocks },
    { id: 'ai', label: 'AI', icon: Bot },
    { id: 'notes', label: 'Notes', icon: StickyNote },
    ...(showLauncher ? [{ id: 'launcher' as WidgetId, label: 'Launcher', icon: Rocket }] : []),
    ...(showHistory ? [{ id: 'history' as WidgetId, label: 'History', icon: History }] : []),
  ]);

  function createNewTerminalTab(shellCommand?: string) {
    if (onNewTabOverride) {
      return onNewTabOverride(shellCommand);
    }

    const tabNumber = tabs.length + 1;
    const actualShell = shellCommand || settings.defaultShell;
    return terminalActions.createTabWithProcess({
      title: `Terminal ${tabNumber}`,
      workingDirectory: settings.workingDirectory,
      shell: actualShell,
    });
  }

  function handleWidgetToggle(widget: WidgetId) {
    widgetRail = toggleWidget(widgetRail, widget);
    saveWidgetRailState(widgetRail);
  }

  function handleRerun(tabId: string, command: string) {
    sessionRefs[tabId]?.rerunCommand(command);
  }

  async function handleDeepLinks() {
    if (deepLinkHandled) return;
    deepLinkHandled = true;

    const params = page.url.searchParams;
    const command = params.get('command');
    const containerId = params.get('container');
    const projectId = params.get('project');

    if (projectId) {
      goto(projectTerminalHref(projectId));
      return;
    }

    if (containerId) {
      const shell = navigator.userAgent.includes('Windows') ? 'cmd.exe' : 'bash';
      const command = `docker exec -it ${containerId} ${shell}`;
      const tabId = terminalActions.createTabWithProcess({
        title: `Container ${containerId.slice(0, 8)}`,
        workingDirectory: settings.workingDirectory,
        shell: command,
        icon: TERMINAL_ICONS.container,
        resourceName: 'container',
        resourceId: containerId,
      });
      terminalActions.setActiveTab(tabId);
    }

    if (command) {
      // Always a fresh tab: the active one may be busy (dev server, prompt). The
      // session runs `initialCommand` once its PTY is ready.
      const tabId = createNewTerminalTab();
      if (tabId) {
        terminalActions.setActiveTab(tabId);
        pendingCommandTabId = tabId;
        pendingCommand = command;
      }
    }
  }

  // Mount a tab's session on first activation only. Restored background tabs sit
  // in display:none (0x0), so xterm/PTY would start at 80x24 and ConPTY reflows
  // garbage into the prompt when the tab is first shown and resized.
  const visited = $state<Record<string, boolean>>({});
  $effect(() => {
    if (activeTabId && !visited[activeTabId]) visited[activeTabId] = true;
  });

  let pendingCommand = $state<string | null>(null);
  /** Only this tab gets `pendingCommand`, or any tab first shown later would re-run it. */
  let pendingCommandTabId = $state<string | null>(null);
  const sessionRefs = $state<Record<string, ReturnType<typeof TerminalSession> | null>>({});

  onMount(() => {
    commandBlockStore.startShellIntegrationListener();

    if (autoCreateTab && tabs.length === 0) {
      createNewTerminalTab();
    } else if (tabs.length > 0 && (!activeTabId || !tabs.some((tab) => tab.id === activeTabId))) {
      terminalActions.setActiveTab(tabs[0].id);
    }

    handleDeepLinks();
  });

  $effect(() => {
    saveWidgetRailState(widgetRail);
  });

  $effect(() => {
    if (tabs.length > 0 && (!activeTabId || !tabs.some((tab) => tab.id === activeTabId))) {
      terminalActions.setActiveTab(tabs[0].id);
    }
  });
</script>

<TabContainer
  onNewTab={createNewTerminalTab}
  {tabFilter}
  className="terminal-workspace h-full bg-background"
>
  {#if tabs.length === 0}
    <div class="flex h-full items-center justify-center">
      <Button onclick={() => createNewTerminalTab()}>Create New Tab</Button>
    </div>
  {:else}
    {#each tabs as tab (tab.id)}
      {@const sessionSettings = resolveSessionSettings(tab, settings)}
      <div class="h-full w-full" style:display={tab.id === activeTabId ? 'block' : 'none'}>
        {#if visited[tab.id]}
          <div class="flex h-full flex-col">
            <div
              class="divider-edge-b divider-edge-full flex items-center justify-end gap-1 bg-card px-2 py-1"
            >
              {#each widgetToggles as toggle (toggle.id)}
                <Button
                  variant={widgetRail.activeWidgets.includes(toggle.id) ? 'secondary' : 'ghost'}
                  size="sm"
                  class="h-7 gap-1 px-2 text-xs"
                  onclick={() => handleWidgetToggle(toggle.id)}
                >
                  <toggle.icon class="h-3.5 w-3.5" />
                  {toggle.label}
                </Button>
              {/each}
              <Button
                variant="ghost"
                size="sm"
                class="h-7 px-2"
                onclick={() => {
                  widgetRail = {
                    ...widgetRail,
                    open: !widgetRail.open,
                  };
                }}
                title="Toggle widget rail"
              >
                <PanelRight class="h-3.5 w-3.5" />
              </Button>
            </div>

            <div class="min-h-0 flex-1">
              {#if widgetRail.open && widgetRail.activeWidgets.length > 0}
                <ResizablePaneGroup
                  direction={isMobile.current ? 'vertical' : 'horizontal'}
                  class="h-full"
                >
                  <ResizablePane defaultSize={70} minSize={40} class="min-h-0">
                    <div class="h-full min-h-0">
                      {#key `${tab.id}:${sessionSettings.defaultShell}:${sessionSettings.workingDirectory}`}
                        <TerminalSession
                          bind:this={sessionRefs[tab.id]}
                          tabId={tab.id}
                          initialCommand={tab.id === pendingCommandTabId
                            ? (pendingCommand ?? undefined)
                            : undefined}
                          settings={sessionSettings}
                        />
                      {/key}
                    </div>
                  </ResizablePane>
                  <ResizableHandle withHandle />
                  <ResizablePane defaultSize={30} minSize={20}>
                    <div class="flex h-full flex-col divide-y divide-border overflow-hidden">
                      {#if widgetRail.activeWidgets.includes('blocks')}
                        <div class="min-h-0 flex-1">
                          <CommandBlocksPanel
                            tabId={tab.id}
                            integrated={shellSupportsIntegration(sessionSettings.defaultShell)}
                            onRerun={(cmd) => handleRerun(tab.id, cmd)}
                            onExplain={(block) => sessionRefs[tab.id]?.explainError(block)}
                          />
                        </div>
                      {/if}
                      {#if widgetRail.activeWidgets.includes('ai')}
                        <div class="min-h-0 flex-1">
                          <AIAssistantPanel
                            tabId={tab.id}
                            shell={sessionSettings.defaultShell}
                            workingDirectory={sessionSettings.workingDirectory}
                            onRunCommand={(cmd) => handleRerun(tab.id, cmd)}
                          />
                        </div>
                      {/if}
                      {#if widgetRail.activeWidgets.includes('notes')}
                        <div class="min-h-0 flex-1">
                          <NotesPanel tabId={tab.id} />
                        </div>
                      {/if}
                      {#if showLauncher && widgetRail.activeWidgets.includes('launcher')}
                        <div class="min-h-0 flex-1">
                          <SessionLauncher
                            onContainerOpened={(id) => terminalActions.setActiveTab(id)}
                          />
                        </div>
                      {/if}
                      {#if showHistory && widgetRail.activeWidgets.includes('history')}
                        <div class="min-h-0 flex-1">
                          <CommandHistoryPanel tabId={tab.id} />
                        </div>
                      {/if}
                    </div>
                  </ResizablePane>
                </ResizablePaneGroup>
              {:else}
                {#key `${tab.id}:${sessionSettings.defaultShell}:${sessionSettings.workingDirectory}`}
                  <TerminalSession
                    bind:this={sessionRefs[tab.id]}
                    tabId={tab.id}
                    settings={sessionSettings}
                  />
                {/key}
              {/if}
            </div>
          </div>
        {/if}
      </div>
    {/each}
  {/if}
</TabContainer>

{#if activeTabId}
  <CommandPalette
    tabId={activeTabId}
    onKillProcess={() => {}}
    onClearTerminal={() => {}}
    onRerunCommand={(cmd) => handleRerun(activeTabId, cmd)}
  />
{/if}
