<!-- Small badge showing keyboard shortcut hint -->
<script lang="ts">
  import { formatShortcut, parseShortcut } from '../utils/shortcutParser';

  interface Props {
    shortcut: string;
    showOnHover?: boolean;
    variant?: 'default' | 'muted' | 'subtle';
  }

  let { shortcut, showOnHover = false, variant = 'muted' }: Props = $props();

  const formatted = $derived(formatShortcut(parseShortcut(shortcut)));

  const variantClasses = {
    default: 'bg-background border',
    muted: 'bg-muted',
    subtle: 'bg-muted/50',
  };
</script>

<kbd
  class="rounded border px-1.5 py-0.5 font-mono text-xs font-semibold {variantClasses[
    variant
  ]} {showOnHover ? 'opacity-0 transition-opacity group-hover:opacity-100' : ''}"
>
  {formatted}
</kbd>
