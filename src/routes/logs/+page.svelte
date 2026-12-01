<script lang="ts">
  import LogViewer from '$lib/domains/logs/components/LogViewer.svelte';
  import { PageHeader } from '$lib/components/shell';
</script>

<div class="flex h-full min-h-0 flex-col">
  <div class="px-3 py-3">
    <PageHeader title="Logs" description="Live backend and frontend output, errors and crashes" />
  </div>
  <div class="min-h-0 flex-1">
    <LogViewer />
  </div>
</div>
