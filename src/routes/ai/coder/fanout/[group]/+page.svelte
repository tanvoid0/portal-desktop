<!-- /ai/coder/fanout/<group>: one prompt on several models, side by side. (`fanout` is a static
     route next to `[backend]` and wins over it, as `overview` and `portal` do.) -->
<script lang="ts">
  import { page } from '$app/state';
  import FanoutCompare from '$lib/domains/fanout/components/FanoutCompare.svelte';

  const groupId = $derived(page.params.group ?? '');
</script>

<svelte:head>
  <title>Compare models - Portal Desktop</title>
</svelte:head>

<!-- A fresh page per group, so one comparison's state never carries over to the next. -->
{#key groupId}
  <FanoutCompare {groupId} />
{/key}
