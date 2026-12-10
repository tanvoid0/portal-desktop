<!-- How full the model's context window is: the percentage and the tokens, a bar that turns amber
     and then red as it fills, and what the tokens are spent on. Shown for a host that reports it. -->
<script lang="ts">
  import { Progress } from '$lib/components/ui/progress';
  import {
    contextBarColor,
    contextCategoriesForDisplay,
    formatTokenCount,
  } from '$lib/domains/ai/utils/contextUsage.js';
  import type { ContextUsage, LlmUsage } from '$lib/domains/ai/types/index.js';

  interface Props {
    usage: ContextUsage;
    llmUsage?: LlmUsage | null;
  }

  let { usage, llmUsage = null }: Props = $props();

  const percent = $derived(Math.min(100, Math.max(0, usage.percent_used)));
  // The largest few; the rest would be a list longer than the rest of the sidebar.
  const categories = $derived(contextCategoriesForDisplay(usage).slice(0, 5));
</script>

<div class="space-y-1.5">
  <div class="flex items-baseline justify-between gap-2 text-xs">
    <span class="font-medium tabular-nums">{percent.toFixed(0)}% used</span>
    <span class="text-muted-foreground tabular-nums">
      {formatTokenCount(usage.total_estimated)} / {formatTokenCount(usage.context_window)}
    </span>
  </div>
  <Progress value={percent} class="h-1.5" indicatorClass={contextBarColor(percent)} />
  {#if categories.length > 0}
    <ul class="space-y-0.5 pt-1">
      {#each categories as cat (cat.key)}
        <li class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span class="truncate">{cat.label}</span>
          <span class="shrink-0 tabular-nums">{formatTokenCount(cat.tokens)}</span>
        </li>
      {/each}
    </ul>
  {/if}
  {#if llmUsage && llmUsage.cost_usd > 0}
    <p class="pt-1 text-xs text-muted-foreground tabular-nums">
      Last turn {formatTokenCount(llmUsage.total_tokens)} tokens · ${llmUsage.cost_usd.toFixed(4)}
    </p>
  {/if}
</div>
