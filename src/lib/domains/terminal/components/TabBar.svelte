<script lang="ts">
  import { terminalStore, terminalActions } from '../stores/terminalStore';
  import type { TerminalTab } from '../stores/terminalStore';
  import Plus from '~icons/fa6-solid/plus';
  import X from '~icons/fa6-solid/xmark';
  import { TerminalService } from '../services/terminalService';
  import { Button } from '$lib/components/ui/button';
  import { onMount } from 'svelte';
  import { logger } from '$lib/domains/shared';
  import ShellIcon from './ShellIcon.svelte';
  import ShellProfileSelect from './ShellProfileSelect.svelte';
  import { resolveShellIcon } from '../utils/shellIcons';
  import { windowsTerminalProfileCommand } from '../utils/terminalProfiles';

  const log = logger.createScoped('TabBar');

  interface ShellProfile {
    name: string;
    command: string;
    icon: ReturnType<typeof resolveShellIcon>;
    category: 'shell' | 'windows_terminal';
  }

  /** The part of `get_system_info` read here; the Rust side sends snake_case. */
  interface SystemInfo {
    terminal_profiles?: {
      available_shells?: Record<string, { command?: string }>;
      windows_terminal?: (Parameters<typeof windowsTerminalProfileCommand>[0] & {
        name: string;
        source?: string;
      })[];
    };
  }

  // Props
  interface Props {
    tabs: TerminalTab[];
    onNewTab?: ((profileName?: string) => void) | null;
    showNewTabButton?: boolean;
    closable?: boolean;
    showProfileSelector?: boolean;
  }

  let {
    tabs,
    onNewTab = null,
    showNewTabButton = true,
    closable = true,
    showProfileSelector = true,
  }: Props = $props();

  // Terminal profile state
  let availableProfiles = $state<ShellProfile[]>([]);
  let selectedProfile = $state('');

  // Reactive stores
  const activeTabId = $derived($terminalStore.activeTabId);

  function handleTabClick(tabId: string) {
    terminalActions.setActiveTab(tabId);
  }

  function handleCloseTab(tabId: string, event: Event) {
    event.stopPropagation();
    event.preventDefault();
    const wasActive = activeTabId === tabId;
    const remaining = tabs.filter((tab) => tab.id !== tabId);
    terminalActions.closeTab(tabId);
    if (wasActive && remaining.length > 0) {
      terminalActions.setActiveTab(remaining[0].id);
    }
  }

  async function loadSystemInfo() {
    try {
      // Loading system info for profile selector
      const systemInfo = (await TerminalService.getSystemInfo()) as unknown as SystemInfo;

      if (systemInfo?.terminal_profiles) {
        // Extract available profiles from system info
        const profiles: ShellProfile[] = [];

        // Add available shells
        if (systemInfo.terminal_profiles.available_shells) {
          Object.entries(systemInfo.terminal_profiles.available_shells).forEach(([name, info]) => {
            profiles.push({
              name,
              command: info.command || name,
              icon: resolveShellIcon(name),
              category: 'shell',
            });
          });
        }

        // Add Windows Terminal profiles if available
        if (systemInfo.terminal_profiles.windows_terminal) {
          systemInfo.terminal_profiles.windows_terminal.forEach((profile) => {
            // Only offer profiles Portal can really start; a profile it cannot open
            // (Azure Cloud Shell, the VS developer prompts) used to fall back to
            // PowerShell without a word (QA-317).
            const command = windowsTerminalProfileCommand(profile);
            if (!command) {
              log.debug('Skipping a Windows Terminal profile Portal cannot start', {
                name: profile.name,
                source: profile.source,
              });
              return;
            }
            profiles.push({
              name: profile.name,
              command,
              icon: resolveShellIcon(command),
              category: 'windows_terminal',
            });
          });
        }

        // Remove duplicates based on name
        const uniqueProfiles = profiles.filter(
          (profile, index, self) => index === self.findIndex((p) => p.name === profile.name)
        );

        availableProfiles = uniqueProfiles;

        // Default to a shell with OSC 133 block support (all four below have
        // hooks, Git Bash included when Git for Windows is installed). Order is
        // preference: PowerShell first as the usual Windows default.
        if (availableProfiles.length > 0) {
          const preference = [/pwsh/i, /powershell/i, /zsh/i, /bash/i];
          const preferred = preference
            .map((re) => availableProfiles.find((p) => re.test(p.name)))
            .find(Boolean);
          selectedProfile = (preferred ?? availableProfiles[0]).name;
        }
      } else {
        // No terminal profiles found in system info
        availableProfiles = [];
      }
    } catch (error) {
      log.error('Failed to load system info', { error });
      availableProfiles = [];
    }
  }

  function handleProfileChange(value: string) {
    selectedProfile = value;
    // Profile changed
  }

  function createNewTabWithProfile() {
    // Creating new tab with profile

    // Find the profile and extract just the raw command
    const profile = availableProfiles.find((p) => p.name === selectedProfile);

    if (profile) {
      // Using raw shell command
      if (onNewTab) {
        onNewTab(profile.command); // Pass just the raw shell command
      }
    } else {
      // Profile not found
    }
  }

  onMount(() => {
    if (showProfileSelector) {
      loadSystemInfo();
    }
  });

  function tabTooltip(tab: TerminalTab) {
    const where = tab.currentWorkingDirectory || tab.workingDirectory;
    return where ? `${tab.title} - ${where}` : tab.title;
  }

  function getTabStatusColor(tab: TerminalTab) {
    switch (tab.status) {
      case 'active':
        return 'border-status-info';
      case 'loading':
        return 'border-status-warning';
      case 'error':
        return 'border-status-error';
      default:
        return 'border-transparent';
    }
  }
</script>

<div class="tab-bar divider-edge-b divider-edge-full flex min-h-[40px] items-center bg-card">
  <!-- Tab List -->
  <div class="flex min-w-0 flex-1 overflow-x-auto" role="tablist">
    {#each tabs as tab (tab.id)}
      <div
        onclick={() => handleTabClick(tab.id)}
        class="tab divider-edge-r flex min-w-28 shrink-0 cursor-pointer items-center space-x-2 border-b-2 px-4 py-2 text-sm transition-colors {activeTabId ===
        tab.id
          ? 'bg-accent text-accent-foreground'
          : 'bg-card text-muted-foreground hover:bg-accent/60 hover:text-foreground'} {getTabStatusColor(
          tab
        )}"
        role="tab"
        aria-selected={activeTabId === tab.id}
        aria-label="Tab: {tab.title}"
        tabindex="0"
        onkeydown={(e) => e.key === 'Enter' && handleTabClick(tab.id)}
        title={tabTooltip(tab)}
      >
        <ShellIcon {tab} size="sm" />
        <span class="max-w-32 truncate">{tab.title}</span>
        {#if closable && tab.closable !== false && tabs.length > 1}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            class="ml-1 h-6 w-6 text-muted-foreground"
            onclick={(e) => handleCloseTab(tab.id, e)}
            aria-label="Close tab"
          >
            <X class="h-3 w-3" />
          </Button>
        {/if}
      </div>
    {/each}
  </div>

  <!-- Profile Selector -->
  {#if showProfileSelector}
    <div class="flex items-center space-x-2 px-2">
      <ShellProfileSelect
        profiles={availableProfiles}
        bind:value={selectedProfile}
        onSelect={handleProfileChange}
        placeholder={availableProfiles.length === 0 ? 'Loading profiles...' : 'Select shell...'}
        disabled={availableProfiles.length === 0}
      />
    </div>
  {/if}

  <!-- New Tab Button -->
  {#if showNewTabButton && onNewTab}
    <Button
      variant="ghost"
      size="sm"
      onclick={createNewTabWithProfile}
      class="p-2 text-muted-foreground hover:bg-accent hover:text-foreground"
      type="button"
      aria-label="New tab"
      title="New Tab with selected profile (Ctrl+T)"
    >
      <Plus class="h-4 w-4" />
    </Button>
  {/if}
</div>

<style>
  .tab-bar {
    scrollbar-width: thin;
    scrollbar-color: hsl(var(--muted-foreground) / 0.4) hsl(var(--muted));
  }

  .tab-bar::-webkit-scrollbar {
    height: 4px;
  }

  .tab-bar::-webkit-scrollbar-track {
    background: hsl(var(--muted));
  }

  .tab-bar::-webkit-scrollbar-thumb {
    background: hsl(var(--muted-foreground) / 0.4);
    border-radius: 2px;
  }

  .tab-bar::-webkit-scrollbar-thumb:hover {
    background: hsl(var(--muted-foreground) / 0.6);
  }

  .tab {
    white-space: nowrap;
  }
</style>
