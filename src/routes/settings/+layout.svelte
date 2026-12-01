<!--
	Settings Layout - Shared layout for all settings pages with sidebar and top bar
-->

<script lang="ts">
  import { onMount } from 'svelte';
  import type { Snippet } from 'svelte';
  import SettingsNavigation, {
    activeSectionLabel,
  } from '$lib/domains/settings/components/SettingsNavigation.svelte';
  import ShellSidebarLayout from '$lib/components/shell/shell-sidebar-layout.svelte';
  import PageContainer from '$lib/components/shell/page-container.svelte';
  import IconAction from '$lib/components/shell/icon-action.svelte';
  import {
    settingsActions,
    settings,
    isLoadingSettings,
    settingsError,
  } from '$lib/domains/settings/stores/settingsStore';
  import { Card } from '$lib/components/ui/card';
  import Settings from '~icons/fa6-solid/gear';
  import Download from '~icons/fa6-solid/download';
  import RotateCcw from '~icons/fa6-solid/rotate-left';
  import Save from '~icons/fa6-solid/floppy-disk';
  import Loader2 from '~icons/fa6-solid/spinner';
  import { toast } from '$lib/utils/toast';
  import { confirmAction } from '$lib/utils/confirm';
  import { logger } from '$lib/domains/shared';
  import { PageLoading, PageError } from '$lib/components/shell';
  import { get } from 'svelte/store';
  import { page } from '$app/state';

  // Get children snippet from props for Svelte 5
  let { children }: { children: Snippet<[]> } = $props();

  let isSaving = $state(false);
  let isExporting = $state(false);
  let isResetting = $state(false);

  onMount(async () => {
    // Only load if settings haven't been loaded yet
    const currentSettings = get(settings);
    if (currentSettings) {
      return; // Settings already loaded
    }

    try {
      await settingsActions.loadSettings();
    } catch (err) {
      logger.error('Failed to load settings', {
        context: 'SettingsLayout',
        error: err,
      });
      toast.error('Failed to load settings');
    }
  });

  async function handleSave() {
    const settingsData = get(settings);
    if (!settingsData) return;

    isSaving = true;
    try {
      await settingsActions.saveSettings(settingsData);
      toast.success('Settings saved successfully');
    } catch (err) {
      logger.error('Failed to save settings', {
        context: 'SettingsLayout',
        error: err,
      });
      toast.error('Failed to save settings');
    } finally {
      isSaving = false;
    }
  }

  async function handleExport() {
    const settingsData = get(settings);
    if (!settingsData) return;

    isExporting = true;
    try {
      const exportedSettings = await settingsActions.exportSettings();

      // Create download link
      const blob = new Blob([exportedSettings], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `portal-desktop-settings-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast.success('Settings exported successfully');
    } catch (err) {
      logger.error('Failed to export settings', {
        context: 'SettingsLayout',
        error: err,
      });
      toast.error('Failed to export settings');
    } finally {
      isExporting = false;
    }
  }

  async function handleReset() {
    const confirmed = await confirmAction(
      'This resets every setting to its default, including theme and custom colors. This cannot be undone.',
      'Reset all settings',
      { confirmLabel: 'Reset', destructive: true }
    );
    if (!confirmed) return;

    isResetting = true;
    try {
      await settingsActions.resetSettings();
      toast.success('Settings reset to defaults');
    } catch (err) {
      logger.error('Failed to reset settings', {
        context: 'SettingsLayout',
        error: err,
      });
      toast.error('Failed to reset settings');
    } finally {
      isResetting = false;
    }
  }

  const sectionLabel = $derived(activeSectionLabel(page.url.pathname));
</script>

<svelte:head>
  <title>Settings - Portal Desktop</title>
</svelte:head>

<div class="flex h-full min-h-0 w-full flex-col overflow-hidden">
  <!-- Top Bar -->
  <div
    class="divider-edge-b divider-edge-full flex-shrink-0 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60"
  >
    <div class="flex items-center justify-between gap-3 px-4 py-4 md:px-6 3xl:px-8">
      <div class="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <h1 class="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Settings class="h-6 w-6" />
          Settings{sectionLabel ? ` › ${sectionLabel}` : ''}
        </h1>
        <p class="text-sm text-muted-foreground">
          Configure your application preferences and behavior
        </p>
      </div>
      <div class="flex shrink-0 gap-2">
        <IconAction
          label="Export Settings"
          variant="outline"
          class="h-9 w-9"
          onclick={handleExport}
          disabled={isExporting || !$settings}
        >
          {#snippet icon()}
            {#if isExporting}
              <Loader2 class="h-4 w-4 animate-spin" />
            {:else}
              <Download class="h-4 w-4" />
            {/if}
          {/snippet}
        </IconAction>
        <IconAction
          label="Reset to Defaults"
          variant="outline"
          class="h-9 w-9"
          onclick={handleReset}
          disabled={isResetting}
        >
          {#snippet icon()}
            {#if isResetting}
              <Loader2 class="h-4 w-4 animate-spin" />
            {:else}
              <RotateCcw class="h-4 w-4" />
            {/if}
          {/snippet}
        </IconAction>
        <IconAction
          label="Save Changes"
          variant="default"
          class="h-9 w-9"
          onclick={handleSave}
          disabled={isSaving || !$settings}
        >
          {#snippet icon()}
            {#if isSaving}
              <Loader2 class="h-4 w-4 animate-spin" />
            {:else}
              <Save class="h-4 w-4" />
            {/if}
          {/snippet}
        </IconAction>
      </div>
    </div>
  </div>

  <ShellSidebarLayout mobileTriggerLabel="Settings menu">
    {#snippet sidebar()}
      <div class="p-4">
        <Card class="w-full gap-0 overflow-hidden p-1.5">
          <SettingsNavigation />
        </Card>
      </div>
    {/snippet}

    <div class="min-h-0 flex-1 overflow-y-auto">
      <PageContainer variant="readable" class="py-6">
        {#if $isLoadingSettings}
          <PageLoading message="Loading settings..." />
        {:else if $settingsError}
          <PageError
            title="Failed to load settings"
            message={$settingsError}
            onRetry={() => settingsActions.loadSettings()}
          />
        {:else}
          {@render children()}
        {/if}
      </PageContainer>
    </div>
  </ShellSidebarLayout>
</div>
