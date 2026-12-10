<!-- One block of the session sidebar: a small heading (with an optional control at its end) and its
     content, set off from the block above by a soft rule. -->
<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    /** A control at the end of the heading, e.g. a "+". */
    action?: Snippet;
    children: Snippet;
  }

  let { title, action, children }: Props = $props();
</script>

<section class="divider-edge-t space-y-1 px-3 py-3 first:after:hidden">
  <div class="flex h-6 items-center justify-between gap-2">
    <h3 class="text-xs font-medium text-muted-foreground">{title}</h3>
    {@render action?.()}
  </div>
  {@render children()}
</section>
