<!--
	Languages Settings - Manage languages with intelligent recommendations
-->

<script lang="ts">
  import Code from '~icons/fa6-solid/code';
  import { patternCollector } from '$lib/domains/learning';
  import ItemSettings from './shared/ItemSettings.svelte';
  import { languageServiceAdapter } from './shared/serviceAdapters';
  import type { Language, SuggestedLanguage } from '$lib/domains/languages/types';

  const config = {
    itemName: 'Language',
    itemNamePlural: 'Languages',
    emptyIcon: Code,
    emptyMessage: 'No languages added yet',
    emptySearchMessage: 'No languages match your search',
    service: languageServiceAdapter,
    recommendationPatternType: 'config' as const,
    recommendationDataKey: 'language',
    // Behind the Learning switch: with learning Off these record nothing.
    onItemAdded: (item: Language) => patternCollector.collectSettingsItems('language', [item]),
    onItemsBatchAdded: (items: Language[]) =>
      patternCollector.collectSettingsItems('language', items),
  };
</script>

<ItemSettings {config} />
