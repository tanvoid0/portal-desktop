<!--
	Frameworks Settings - Manage frameworks with intelligent recommendations
-->

<script lang="ts">
  import Package from '~icons/fa6-solid/box-open';
  import { patternCollector } from '$lib/domains/learning';
  import ItemSettings from './shared/ItemSettings.svelte';
  import { frameworkServiceAdapter } from './shared/serviceAdapters';
  import type { Framework, SuggestedFramework } from '$lib/domains/ide/services/ideService';

  const config = {
    itemName: 'Framework',
    itemNamePlural: 'Frameworks',
    emptyIcon: Package,
    emptyMessage: 'No frameworks added yet',
    emptySearchMessage: 'No frameworks match your search',
    service: frameworkServiceAdapter,
    recommendationPatternType: 'framework' as const,
    recommendationDataKey: 'framework',
    // Behind the Learning switch: with learning Off these record nothing.
    onItemAdded: (item: Framework) => patternCollector.collectSettingsItems('framework', [item]),
    onItemsBatchAdded: (items: Framework[]) =>
      patternCollector.collectSettingsItems('framework', items),
  };
</script>

<ItemSettings {config} />
