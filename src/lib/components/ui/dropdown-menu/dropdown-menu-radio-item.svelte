<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import CircleIcon from '~icons/fa6-solid/circle';
  import { cn, type WithoutChild } from '$lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    children: childrenProp,
    indicator = 'dot',
    ...restProps
  }: WithoutChild<DropdownMenuPrimitive.RadioItemProps> & {
    /** `none` leaves the dot out, for a row that draws its own mark of the chosen one. */
    indicator?: 'dot' | 'none';
  } = $props();
</script>

<DropdownMenuPrimitive.RadioItem
  bind:ref
  data-slot="dropdown-menu-radio-item"
  class={cn(
    "relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pe-2 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    indicator === 'dot' && 'ps-8',
    className
  )}
  {...restProps}
>
  {#snippet children({ checked })}
    {#if indicator === 'dot'}
      <span class="pointer-events-none absolute start-2 flex size-3.5 items-center justify-center">
        {#if checked}
          <CircleIcon class="size-2 fill-current" />
        {/if}
      </span>
    {/if}
    {@render childrenProp?.({ checked })}
  {/snippet}
</DropdownMenuPrimitive.RadioItem>
