<script lang="ts">
  import { page } from '$app/state';
  import LogDetails from '$lib/domains/logs/components/LogDetails.svelte';
</script>

<!-- Not a number reads as a line that is not there. -->
<LogDetails seq={Number(page.params.seq ?? NaN)} />
