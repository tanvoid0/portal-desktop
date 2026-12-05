<!--
	Package Managers Settings - Manage package managers with intelligent recommendations
-->

<script lang="ts">
  import Package from '~icons/fa6-solid/box-open';
  import { patternCollector } from '$lib/domains/learning';
  import ItemSettings from './shared/ItemSettings.svelte';
  import { packageManagerServiceAdapter } from './shared/serviceAdapters';
  import type {
    PackageManager,
    SuggestedPackageManager,
  } from '$lib/domains/package_managers/types';

  const config = {
    itemName: 'Package Manager',
    itemNamePlural: 'Package Managers',
    emptyIcon: Package,
    emptyMessage: 'No package managers added yet',
    emptySearchMessage: 'No package managers match your search',
    service: packageManagerServiceAdapter,
    recommendationPatternType: 'config' as const,
    recommendationDataKey: 'package_manager',
    // Behind the Learning switch: with learning Off these record nothing.
    onItemAdded: (item: PackageManager) =>
      patternCollector.collectSettingsItems('package_manager', [item]),
    onItemsBatchAdded: (items: PackageManager[]) =>
      patternCollector.collectSettingsItems('package_manager', items),
  };
</script>

<ItemSettings {config} />
