<!-- One row of a chip's menu: a mark, the name with what it does under it, and a tick on the chosen
     one. Goes inside `DropdownMenu.RadioItem indicator="none"`, so the row is laid out the same in
     every chip menu (permission, agent mode, feed detail). -->
<script lang="ts">
  import type { Component } from 'svelte';
  import Check from '~icons/fa6-solid/check';
  import { cn } from '$lib/utils.js';

  interface Props {
    icon: Component<{ class?: string }>;
    label: string;
    /** What choosing it does, a short line under the name. */
    hint?: string;
    checked: boolean;
    /** Extra classes for the mark's tile (a mode's own colour). */
    tileClass?: string;
  }

  let { icon: Icon, label, hint = '', checked, tileClass = '' }: Props = $props();
</script>

<span
  class={cn(
    'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border/60 bg-muted/60 text-muted-foreground',
    checked && 'border-primary/30 bg-primary/10 text-primary',
    tileClass
  )}
>
  <Icon class="size-3.5" />
</span>
<span class="flex min-w-0 flex-1 flex-col gap-0.5">
  <span class="text-sm leading-tight font-medium">{label}</span>
  {#if hint}
    <span class="text-xs leading-snug text-muted-foreground">{hint}</span>
  {/if}
</span>
<Check class={cn('mt-1.5 size-3 shrink-0 text-primary', !checked && 'invisible')} />
