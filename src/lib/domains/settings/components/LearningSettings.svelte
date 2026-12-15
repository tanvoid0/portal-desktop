<!--
	Learning Settings - what Portal remembers about your projects, and how much
-->

<script lang="ts">
  import { Skeleton } from '$lib/components/ui/skeleton';
  import { onMount } from 'svelte';
  import { Label } from '$lib/components/ui/label';
  import { Switch } from '$lib/components/ui/switch';
  import { Separator } from '$lib/components/ui/separator';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import Select from '$lib/components/ui/select.svelte';
  import {
    learningService,
    memoryService,
    getSyncLearnedPatterns,
    setSyncLearnedPatterns,
    type MLIntensity,
    type MemoryStats,
    type CleanupPreview,
  } from '$lib/domains/learning';
  import { logger } from '$lib/domains/shared/services/logger';
  import { formatTime } from '$lib/domains/shared/utils/dateTime';
  import { toast } from '$lib/utils/toast';
  import { warnAndUse } from '$lib/utils/failureToasts';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { confirmAction } from '$lib/utils/confirm';
  import { goto } from '$app/navigation';
  import Brain from '~icons/fa6-solid/brain';
  import Activity from '~icons/fa6-solid/wave-square';
  import Sparkles from '~icons/fa6-solid/wand-magic-sparkles';
  import Zap from '~icons/fa6-solid/bolt';
  import Settings from '~icons/fa6-solid/gear';
  import CheckCircle2 from '~icons/fa6-solid/circle-check';
  import XCircle from '~icons/fa6-solid/circle-xmark';
  import SettingsSection from './shared/SettingsSection.svelte';
  import LearningMemoryUsage from './learning/LearningMemoryUsage.svelte';
  import LearningDashboard from './learning/LearningDashboard.svelte';
  import { intensityOptions, intensityDescriptions } from './learning/intensity';
  import { cleanedText, forgottenText } from './learning/describe';
  import Cloud from '~icons/fa6-solid/cloud-arrow-up';

  const log = logger.createScoped('LearningSettings');

  let mlEnabled = $state(true);
  // The saved switch could not be read: show that, not a guessed On or Off.
  let enabledUnreadable = $state(false);
  let mlIntensity = $state<MLIntensity | null>(null); // Start as null, will be set after load
  let memoryStats = $state<MemoryStats | null>(null);
  let cleanupPreview = $state<CleanupPreview | null>(null);
  let isLoading = $state(false);
  let isSavingEnabled = $state(false);
  let isRefreshing = $state(false);
  let lastUpdate = $state<Date | null>(null);
  // null: not read yet, or unreadable. Never shown as a guessed On or Off.
  let syncPatterns = $state<boolean | null>(null);
  let isSavingSync = $state(false);
  // Bumped when this page deletes data, so the list below reloads.
  let dataVersion = $state(0);

  const intensityIcons = { fast: Zap, light: Sparkles, medium: Brain, deep: Activity };

  onMount(loadSettings);

  async function loadSettings() {
    isLoading = true;
    try {
      const [enabled, intensity, stats, preview, sync] = await Promise.all([
        learningService.getMLEnabled().catch((error: unknown) => {
          toast.error('Could not read the learning setting', getErrorMessage(error, String(error)));
          return null;
        }),
        learningService.getMLIntensity(),
        memoryService.getStats().catch(warnAndUse('Could not load memory usage', null)),
        memoryService.getCleanupPreview().catch(warnAndUse('Could not preview the cleanup', null)),
        getSyncLearnedPatterns().catch((error: unknown) => {
          log.error('Failed to read the sync backup setting', error);
          toast.error(
            'Could not read the sync backup setting',
            getErrorMessage(error, String(error))
          );
          return null;
        }),
      ]);
      syncPatterns = sync;
      enabledUnreadable = enabled === null;
      // Portal records nothing while the setting is unreadable, so show Off, not a guess.
      mlEnabled = enabled ?? false;
      mlIntensity = intensity;
      memoryStats = stats;
      cleanupPreview = preview;
      lastUpdate = new Date();
      log.info('Learning settings loaded');
    } catch (error) {
      log.error('Failed to load learning settings', error);
      toast.error('Failed to load learning settings');
    } finally {
      isLoading = false;
    }
  }

  /** `mlEnabled` is bound to the switch, so it already holds `next` when this runs. */
  async function handleToggleEnabled(next: boolean) {
    isSavingEnabled = true;
    try {
      await learningService.setMLEnabled(next);
      toast.success(`Learning turned ${next ? 'on' : 'off'}`);
    } catch (error) {
      log.error('Failed to toggle ML enabled state', error);
      toast.error(
        `Could not turn learning ${next ? 'on' : 'off'}`,
        error instanceof Error ? error.message : String(error)
      );
      mlEnabled = !next; // The save failed: put the switch and badge back
    } finally {
      isSavingEnabled = false;
    }
  }

  async function handleToggleSync(next: boolean) {
    const previous = syncPatterns;
    isSavingSync = true;
    syncPatterns = next;
    try {
      await setSyncLearnedPatterns(next);
      toast.success(
        next
          ? 'The next sync backup includes learned patterns'
          : 'The next sync backup leaves learned patterns out'
      );
    } catch (error) {
      log.error('Failed to save the sync backup setting', error);
      toast.error(
        'Could not change the sync backup setting',
        getErrorMessage(error, String(error))
      );
      syncPatterns = previous;
    } finally {
      isSavingSync = false;
    }
  }

  async function handleForgetAll() {
    const confirmed = await confirmAction(
      'This deletes everything Portal learned, including protected items, and the activity history. Your learning settings and Terminal history stay. Sync backups you already uploaded keep their copy. This cannot be undone.',
      'Forget everything',
      { confirmLabel: 'Forget everything', destructive: true }
    );
    if (!confirmed) return;

    isRefreshing = true;
    try {
      toast.success(forgottenText(await learningService.forgetEverything()));
    } catch (error) {
      toast.error('Could not forget what was learned', getErrorMessage(error, String(error)));
    } finally {
      // Reload either way: a failure part way through may still have removed some.
      dataVersion += 1;
      await refreshStats();
    }
  }

  async function handleIntensityChange(newIntensity: MLIntensity) {
    try {
      mlIntensity = newIntensity;
      await learningService.setMLIntensity(newIntensity);
      toast.success(
        `Learning level set to ${intensityOptions.find((o) => o.value === newIntensity)?.label}`
      );
    } catch (error) {
      log.error('Failed to set ML intensity', error);
      toast.error('Could not change the learning level');
      await loadSettings(); // Reload to revert
    }
  }

  async function handleCleanup() {
    if (!cleanupPreview) return;

    const totalToDelete = cleanupPreview.events_to_delete + cleanupPreview.patterns_to_delete;
    if (totalToDelete === 0) {
      toast.info('No data to clean up');
      return;
    }

    const confirmed = await confirmAction(
      `This will delete ${totalToDelete} items. Continue?`,
      'Clean up memory'
    );
    if (!confirmed) return;

    isRefreshing = true;
    try {
      const done = await memoryService.cleanup();
      if (done.errors.length > 0) {
        toast.error(
          'Part of the cleanup failed',
          `${done.errors.join('; ')}. ${cleanedText(done)}.`
        );
      } else {
        toast.success(cleanedText(done));
      }
      dataVersion += 1;
      await refreshStats();
    } catch (error) {
      log.error('Failed to cleanup memory', error);
      toast.error('Failed to cleanup memory', getErrorMessage(error, String(error)));
    } finally {
      isRefreshing = false;
    }
  }

  async function refreshStats() {
    isRefreshing = true;
    try {
      [memoryStats, cleanupPreview] = await Promise.all([
        memoryService.getStats().catch(warnAndUse('Could not load memory usage', null)),
        memoryService.getCleanupPreview().catch(warnAndUse('Could not preview the cleanup', null)),
      ]);
      lastUpdate = new Date();
    } catch (error) {
      log.error('Failed to refresh stats', error);
    } finally {
      isRefreshing = false;
    }
  }
</script>

<div class="space-y-6">
  <SettingsSection
    title="How learning works"
    description="Portal remembers how you set projects up so it can fill things in next time"
    icon={Brain}
  >
    <ul class="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
      <li>
        <span class="font-medium text-foreground">What it records:</span>
        the framework, package manager, build and start commands and dev port you save on a project, the
        frameworks, languages and package managers you add in Settings, and the commands you run in the
        Terminal. Anything that looks like it holds a password or token is left out, as is a command you
        start with a space. That check is a best guess, so do not rely on it for secrets.
      </li>
      <li>
        <span class="font-medium text-foreground">Where it shows up:</span>
        New Project pre-fills commands and the port from past projects with the same stack, and the Frameworks,
        Languages and Package Managers settings list the ones you use most under Recommended.
      </li>
      <li>
        <span class="font-medium text-foreground">Where it is kept:</span>
        in Portal's database on this computer. It goes into an Online sync backup only if you turn that
        on under Online sync backup (off by default), and the activity history never does. Turn learning
        off below and Portal records nothing new: no project setups, nothing you add in Settings and no
        Terminal commands. What it already learned stays and is still used until you forget it.
      </li>
    </ul>
  </SettingsSection>

  <Separator />

  <SettingsSection
    title="Status"
    description="Whether Portal is recording, and at what level"
    icon={Activity}
  >
    <div class="flex items-center justify-between">
      <div class="flex items-center gap-2">
        <Label for="ml-enabled" class="text-base font-medium">Learning</Label>
        {#if enabledUnreadable}
          <Badge variant="destructive">
            <XCircle class="mr-1 h-3 w-3" />
            Unknown
          </Badge>
        {:else if mlEnabled}
          <Badge variant="default" class="bg-green-500">
            <CheckCircle2 class="mr-1 h-3 w-3" />
            On
          </Badge>
        {:else}
          <Badge variant="secondary">
            <XCircle class="mr-1 h-3 w-3" />
            Off
          </Badge>
        {/if}
      </div>
      <Switch
        id="ml-enabled"
        bind:checked={mlEnabled}
        onCheckedChange={handleToggleEnabled}
        disabled={isLoading || isSavingEnabled || enabledUnreadable}
      />
    </div>

    {#if enabledUnreadable}
      <div
        class="flex items-center justify-between gap-3 rounded-md bg-muted p-3 text-sm text-muted-foreground"
        role="alert"
      >
        <span> Could not read the learning setting, so Portal records nothing until it can. </span>
        <Button variant="outline" size="sm" onclick={loadSettings} disabled={isLoading}>
          Try again
        </Button>
      </div>
    {/if}

    <Separator />

    <div>
      <Label class="text-sm text-muted-foreground">Level</Label>
      {#if mlIntensity === null}
        <Skeleton class="mt-1 h-6 rounded bg-muted" />
      {:else}
        {@const Icon = intensityIcons[mlIntensity]}
        <div class="mt-1 flex items-center gap-2">
          <Icon class="h-4 w-4" />
          <span class="font-medium capitalize">{mlIntensity}</span>
        </div>
      {/if}
    </div>

    {#if lastUpdate}
      <div class="text-xs text-muted-foreground">
        Last updated: {formatTime(lastUpdate, { seconds: true })}
      </div>
    {/if}
  </SettingsSection>

  <SettingsSection
    title="What Portal remembers"
    description="Pick how much Portal may record. Changes apply as soon as you pick one."
    icon={Settings}
  >
    <div class="space-y-2">
      <Label for="learning-level">Level</Label>
      {#if mlIntensity !== null}
        <Select
          id="learning-level"
          options={intensityOptions.map((o) => ({
            value: o.value,
            label: `${o.label} - ${o.description}`,
          }))}
          defaultValue={mlIntensity}
          onSelect={(value) => value && handleIntensityChange(value as MLIntensity)}
          disabled={!mlEnabled || isLoading}
        />
      {:else}
        <Skeleton class="h-10 border border-input bg-muted" />
      {/if}
      {#if mlIntensity !== null}
        <p class="text-sm text-muted-foreground">
          {intensityDescriptions[mlIntensity]}
        </p>
      {/if}
    </div>

    {#if !mlEnabled && !enabledUnreadable}
      <div class="rounded-md bg-muted p-3 text-sm text-muted-foreground">
        Turn learning on above to change the level.
      </div>
    {/if}
  </SettingsSection>

  <SettingsSection
    title="Online sync backup"
    description="Whether what Portal learned goes into your backup"
    icon={Cloud}
  >
    <div class="flex items-center justify-between gap-4">
      <Label for="sync-learned" class="text-sm font-medium">
        Include learned patterns in the Online sync backup
      </Label>
      <Switch
        id="sync-learned"
        bind:checked={() => syncPatterns === true, handleToggleSync}
        disabled={syncPatterns === null || isSavingSync}
      />
    </div>

    <p class="text-sm text-muted-foreground">
      {#if syncPatterns === true}
        On: everything listed under Learned, including the text of Terminal commands, goes into your
        backup (encrypted with your sync password) and comes back when you restore it. The activity
        history never goes in.
      {:else if syncPatterns === false}
        Off: learned patterns stay on this computer and are left out of your backup. Restoring such
        a backup brings none back, and replaces what that computer had learned. Backups you uploaded
        earlier still hold what was in them.
      {:else if isLoading}
        Reading the setting...
      {:else}
        Could not read this setting.
      {/if}
    </p>
    {#if syncPatterns === null && !isLoading}
      <Button variant="outline" size="sm" onclick={loadSettings}>Try again</Button>
    {/if}
  </SettingsSection>

  <LearningMemoryUsage
    {memoryStats}
    {cleanupPreview}
    {isLoading}
    {isRefreshing}
    onCleanup={handleCleanup}
    onRefresh={refreshStats}
    onForgetAll={handleForgetAll}
  />

  <LearningDashboard refreshToken={dataVersion} onChanged={refreshStats} />

  <Separator />

  <SettingsSection
    title="AI Provider Configuration"
    description="AI provider settings have been moved to the dedicated AI page"
    icon={Sparkles}
    contentClass=""
  >
    <Button onclick={() => goto('/settings/ai')}>
      <Sparkles class="mr-2 h-4 w-4" />
      Go to AI Providers
    </Button>
  </SettingsSection>
</div>
