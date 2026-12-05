<!-- The stored JSON for a learning row, hidden until asked for. -->
<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { formatPatternData } from './format';

  interface Props {
    data: Record<string, unknown>;
  }

  const { data }: Props = $props();
  let open = $state(false);
</script>

<div class="min-w-0">
  <Button
    variant="link"
    size="sm"
    class="h-auto p-0 text-xs"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    {open ? 'Hide raw' : 'Show raw'}
  </Button>
  {#if open}
    <pre
      class="mt-1 max-h-32 overflow-auto rounded bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap">{formatPatternData(
        data
      )}</pre>
  {/if}
</div>
