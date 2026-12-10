<script lang="ts">
  import { Command as CommandPrimitive, useId } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    children,
    heading,
    headingIcon,
    value,
    ...restProps
  }: CommandPrimitive.GroupProps & {
    heading?: string;
    /** A mark drawn before the heading text (a provider's logo). */
    headingIcon?: Snippet;
  } = $props();
</script>

<CommandPrimitive.Group
  bind:ref
  data-slot="command-group"
  class={cn('overflow-hidden p-1 text-foreground', className)}
  value={value ?? heading ?? `----${useId()}`}
  {...restProps}
>
  {#if heading}
    <CommandPrimitive.GroupHeading
      class={cn(
        'px-2 py-1.5 text-xs font-medium text-muted-foreground',
        headingIcon && 'flex items-center gap-1.5'
      )}
    >
      {@render headingIcon?.()}
      {heading}
    </CommandPrimitive.GroupHeading>
  {/if}
  <CommandPrimitive.GroupItems {children} />
</CommandPrimitive.Group>
