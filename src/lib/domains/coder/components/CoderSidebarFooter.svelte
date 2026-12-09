<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import Settings2 from '~icons/fa6-solid/sliders';
  import Sparkles from '~icons/fa6-solid/wand-magic-sparkles';
  import ChartLine from '~icons/fa6-solid/chart-line';
  import Trash2 from '~icons/fa6-solid/trash';
  import { goto } from '$app/navigation';
  import { AI_PROVIDER_SETTINGS_PATH } from '$lib/config/ai-nav';
  import { OVERVIEW_PATH } from '$lib/config/agents-tabs';
  import { coderSession } from '../state/coderSession.svelte.js';
  import type { PermissionRule } from '../types.js';

  interface Props {
    showRules?: boolean;
    onToggleRules?: () => void;
    /** The provider and permission-rule buttons; Portal's own settings. */
    showSettings?: boolean;
    /** A link to the cross-agent Overview page. */
    showOverview?: boolean;
  }

  let {
    showRules = false,
    onToggleRules,
    showSettings = true,
    showOverview = false,
  }: Props = $props();

  function removeRule(r: PermissionRule) {
    coderSession.removeRule(r);
  }
</script>

<div class="divider-edge-t divider-edge-full shrink-0 space-y-1.5 bg-muted/20 px-3 py-1.5">
  <div class="flex items-center justify-between gap-2">
    {#if showOverview}
      <Button
        size="sm"
        variant="ghost"
        class="h-6 gap-1.5 px-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase"
        title="All agent runs: status, usage and failures"
        onclick={() => goto(OVERVIEW_PATH)}
      >
        <ChartLine class="h-3 w-3" />
        Overview
      </Button>
    {:else}
      <span class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        Settings
      </span>
    {/if}
    {#if showSettings}
      <div class="flex items-center gap-0.5">
        <Button
          size="icon"
          variant="ghost"
          class="h-6 w-6"
          title="AI provider settings"
          onclick={() => goto(AI_PROVIDER_SETTINGS_PATH)}
        >
          <Sparkles class="h-3.5 w-3.5" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          class="h-6 w-6"
          title="Permission rules"
          onclick={() => onToggleRules?.()}
        >
          <Settings2 class="h-3.5 w-3.5" />
        </Button>
      </div>
    {/if}
  </div>

  {#if showSettings && showRules}
    <div class="rounded border border-border/60 bg-background p-2 text-xs">
      <div class="mb-1.5 font-medium">Allow / deny rules</div>
      {#if coderSession.rules.length === 0}
        <p class="text-muted-foreground">
          No saved rules. "Accept &amp; remember" on an approval adds one.
        </p>
      {:else}
        <ul class="max-h-32 space-y-1 overflow-y-auto">
          {#each coderSession.rules as r}
            <li class="flex items-center gap-1.5">
              <Badge variant={r.allow ? 'secondary' : 'destructive'} class="text-xs">
                {r.allow ? 'allow' : 'deny'}
              </Badge>
              <span class="truncate font-mono">{r.tool}</span>
              <span class="truncate font-mono text-muted-foreground">{r.pattern || '*'}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                class="ml-auto h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
                onclick={() => removeRule(r)}
                title="Remove rule"
              >
                <Trash2 class="h-3 w-3" />
              </Button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>
