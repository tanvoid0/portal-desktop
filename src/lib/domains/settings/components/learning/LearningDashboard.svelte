<!-- Learning dashboard: what Portal learned, the activity it noted, and stored preferences. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Separator } from '$lib/components/ui/separator';
  import { Button } from '$lib/components/ui/button';
  import { Tabs, TabsList, TabsTrigger, TabsContent } from '$lib/components/ui/tabs';
  import {
    learningService,
    type LearnedPattern,
    type LearningEvent,
    type UserPreference,
  } from '$lib/domains/learning';
  import { logger } from '$lib/domains/shared/services/logger';
  import { toast } from '$lib/utils/toast';
  import { warnAndUse } from '$lib/utils/failureToasts';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import Activity from '~icons/fa6-solid/wave-square';
  import Eye from '~icons/fa6-solid/eye';
  import Sparkles from '~icons/fa6-solid/wand-magic-sparkles';
  import Star from '~icons/fa6-solid/star';
  import RefreshCw from '~icons/fa6-solid/rotate';
  import SettingsSection from '../shared/SettingsSection.svelte';
  import LearningPatternsTab from './LearningPatternsTab.svelte';
  import LearningEventsTab from './LearningEventsTab.svelte';
  import LearningPreferencesTab from './LearningPreferencesTab.svelte';
  import { forgottenOneText } from './describe';

  const log = logger.createScoped('LearningDashboard');

  interface Props {
    /** Bumped by the page when it changed the data (Clean Up, Forget everything). */
    refreshToken?: number;
    /** Something was removed here, so the page's counts are out of date. */
    onChanged?: () => void;
  }

  const { refreshToken = 0, onChanged = () => {} }: Props = $props();

  // The switches and level on this page are stored as preferences too; they are the
  // user's own settings, not something Portal learned. Mirrors SETTING_PREFERENCES in Rust.
  const SETTING_PREFERENCES = new Set(['ml_enabled', 'ml_intensity', 'sync_learned_patterns']);

  let patterns = $state<LearnedPattern[]>([]);
  let events = $state<LearningEvent[]>([]);
  let preferences = $state<UserPreference[]>([]);
  let isLoadingDashboard = $state(false);
  let activeTab = $state<'patterns' | 'events' | 'preferences'>('patterns');

  $effect(() => {
    void refreshToken;
    untrack(() => void loadDashboardData());
  });

  async function loadDashboardData() {
    isLoadingDashboard = true;
    try {
      let allPreferences: UserPreference[];
      [patterns, events, allPreferences] = await Promise.all([
        learningService
          .getAllPatterns(100)
          .catch(warnAndUse('Could not load learned patterns', [])),
        learningService.getRecentEvents(50).catch(warnAndUse('Could not load learning events', [])),
        learningService
          .getAllPreferences()
          .catch(warnAndUse('Could not load learned preferences', [])),
      ]);
      preferences = allPreferences.filter((p) => !SETTING_PREFERENCES.has(p.preference_type));
      log.info('Dashboard data loaded', {
        patterns: patterns.length,
        events: events.length,
        preferences: preferences.length,
      });
    } catch (error) {
      log.error('Failed to load dashboard data', error);
      toast.error('Failed to load learning data');
    } finally {
      isLoadingDashboard = false;
    }
  }

  async function togglePatternImportant(patternId: number, isImportant: boolean) {
    try {
      await learningService.markPatternImportant(patternId, isImportant);
      patterns = await learningService
        .getAllPatterns(100)
        .catch(warnAndUse('Could not reload learned patterns', patterns));
      toast.success(isImportant ? 'Protected from cleanup' : 'Cleanup may remove this again');
      onChanged();
    } catch (error) {
      log.error('Failed to toggle pattern importance', error);
      toast.error('Could not change the protection', getErrorMessage(error, String(error)));
    }
  }

  async function forgetPattern(patternId: number) {
    let removedEntries: number;
    try {
      removedEntries = await learningService.forgetPattern(patternId);
    } catch (error) {
      toast.error('Could not forget this item', getErrorMessage(error, String(error)));
      return;
    }
    toast.success('Forgotten', forgottenOneText(removedEntries));
    patterns = patterns.filter((p) => p.id !== patternId);
    // Reload without the loading placeholder, so the list keeps its place: it is capped, so
    // another item may move in, and the activity entries holding it went too.
    [patterns, events] = await Promise.all([
      learningService
        .getAllPatterns(100)
        .catch(warnAndUse('Could not reload learned patterns', patterns)),
      learningService.getRecentEvents(50).catch(warnAndUse('Could not reload activity', events)),
    ]);
    onChanged();
  }
</script>

{#snippet placeholder(loadingText: string, empty: string, emptyHint: string, count: number)}
  {#if isLoadingDashboard}
    <div class="py-8 text-center text-muted-foreground">{loadingText}</div>
  {:else if count === 0}
    <div class="py-8 text-center text-muted-foreground">
      <p>{empty}</p>
      <p class="mt-2 text-xs">{emptyHint}</p>
    </div>
  {/if}
{/snippet}

<SettingsSection
  title="What Portal has learned"
  description="Choices Portal remembered so it can fill things in for you next time"
  icon={Eye}
  contentClass=""
>
  <p class="mb-4 text-sm text-muted-foreground">
    Learned is what Portal can reuse, like the commands you usually start a project with. Activity
    is a short history of what it noticed and is not used for suggestions. Choose &ldquo;Show
    raw&rdquo; on a row to see exactly what is stored. &ldquo;Forget this&rdquo; removes the item
    and the activity entries holding it; your Terminal command history stays.
  </p>
  <Tabs bind:value={activeTab}>
    <TabsList>
      <TabsTrigger value="patterns">
        <Sparkles class="mr-2 h-4 w-4" />
        Learned ({patterns.length})
      </TabsTrigger>
      <TabsTrigger value="events">
        <Activity class="mr-2 h-4 w-4" />
        Activity ({events.length})
      </TabsTrigger>
      {#if preferences.length > 0}
        <TabsTrigger value="preferences">
          <Star class="mr-2 h-4 w-4" />
          Preferences ({preferences.length})
        </TabsTrigger>
      {/if}
    </TabsList>

    <TabsContent value="patterns" class="mt-4 space-y-4">
      {@render placeholder(
        'Loading what Portal learned...',
        'Nothing learned yet.',
        'Save a project from New Project and its setup will show up here.',
        patterns.length
      )}
      {#if !isLoadingDashboard && patterns.length > 0}
        <LearningPatternsTab
          {patterns}
          onToggleImportant={togglePatternImportant}
          onForget={forgetPattern}
        />
      {/if}
    </TabsContent>

    <TabsContent value="events" class="mt-4 space-y-4">
      {@render placeholder(
        'Loading activity...',
        'No activity recorded yet.',
        'Projects you create and Terminal commands you run will be noted here.',
        events.length
      )}
      {#if !isLoadingDashboard && events.length > 0}<LearningEventsTab {events} />{/if}
    </TabsContent>

    {#if preferences.length > 0}
      <TabsContent value="preferences" class="mt-4 space-y-4">
        {#if !isLoadingDashboard}
          <LearningPreferencesTab {preferences} />
        {/if}
      </TabsContent>
    {/if}
  </Tabs>

  <Separator class="my-4" />

  <div class="flex justify-end">
    <Button variant="ghost" size="sm" onclick={loadDashboardData} disabled={isLoadingDashboard}>
      <RefreshCw class="mr-2 h-4 w-4 {isLoadingDashboard ? 'animate-spin' : ''}" />
      Refresh
    </Button>
  </div>
</SettingsSection>
