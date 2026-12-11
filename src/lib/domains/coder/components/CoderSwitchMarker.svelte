<!-- Where a thread moved to another provider: a thin divider in the feed. The later messages
     are the new provider's, which got the earlier ones as text only. -->
<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { agentBackendsQuery } from '$lib/domains/agents/queries/agentsQueries.js';
  import { providerLabel } from '$lib/domains/agents/utils/switchProvider.js';
  import { modelLabel } from '../utils/modelChoices.js';

  interface Props {
    /** The backend id the thread moved to. */
    to: string;
    /** Null = that backend's default model. */
    model: string | null;
  }

  let { to, model }: Props = $props();

  const backendsQuery = createQuery(agentBackendsQuery);
  const backends = $derived(backendsQuery.data ?? []);
  const label = $derived(
    `${providerLabel(backends, to)} · ${modelLabel({ provider: to, llmProvider: null, model }, backends)}`
  );
</script>

<div class="flex flex-col items-center gap-1 py-1" data-testid="provider-switch">
  <div class="flex w-full items-center gap-3">
    <div class="h-px min-w-0 flex-1 bg-border"></div>
    <span class="max-w-[80%] truncate text-xs font-medium text-muted-foreground" title={label}>
      Continued on {label}
    </span>
    <div class="h-px min-w-0 flex-1 bg-border"></div>
  </div>
  <p class="text-center text-xs text-muted-foreground/80">
    The earlier conversation was passed on as text, without tool state.
  </p>
</div>
