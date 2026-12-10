<!-- The commands offered while a `/` opens the message in the composer. The prompt keeps focus and
     the keyboard (CoderComposer routes the arrows, Enter, Tab and Esc); this only draws the list. -->
<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import Bolt from '~icons/fa6-solid/bolt';
  import Terminal from '~icons/fa6-solid/terminal';
  import Wand from '~icons/fa6-solid/wand-magic-sparkles';
  import { shortcutLabel } from '../utils/coderShortcuts';
  import type { SlashEntry } from '../utils/slashCommand';

  interface Props {
    /** DOM id of the list, which the prompt's `aria-controls` points at. */
    id: string;
    entries: SlashEntry[];
    active: number;
    /** What was typed after the `/`, for the empty answer. */
    query: string;
    error?: string | null;
    onPick: (entry: SlashEntry) => void;
    onHover?: (index: number) => void;
  }

  let { id, entries, active, query, error = null, onPick, onHover = () => {} }: Props = $props();

  // The list can run past its box, so the arrow keys keep the highlighted row in view.
  $effect(() => {
    document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
  });

  /** The right-hand note: the shortcut of an app command, where a file's command lives, or who lists it. */
  function note(entry: SlashEntry): string {
    if (entry.source === 'app') return entry.action ? shortcutLabel(entry.action) : '';
    if (entry.source === 'cli') return 'Claude Code';
    return `${entry.scope === 'user' ? 'your' : 'project'} ${entry.source}`;
  }
</script>

<div
  {id}
  role="listbox"
  aria-label="Commands"
  data-slash-command-menu
  class="absolute inset-x-0 bottom-full z-20 mb-1.5 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-md"
>
  {#each entries as entry, i (`${entry.source}:${entry.scope ?? ''}:${entry.name}`)}
    <Button
      id="{id}-opt-{i}"
      type="button"
      variant="ghost"
      role="option"
      aria-selected={i === active}
      tabindex={-1}
      title={entry.description || `/${entry.name}`}
      class="h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-xs font-normal {i ===
      active
        ? 'bg-accent text-accent-foreground'
        : ''}"
      onpointerdown={(e) => e.preventDefault()}
      onpointermove={() => onHover(i)}
      onclick={() => onPick(entry)}
    >
      {#if entry.source === 'app'}
        <Bolt class="h-3 w-3 shrink-0 text-muted-foreground" />
      {:else if entry.source === 'skill'}
        <Wand class="h-3 w-3 shrink-0 text-muted-foreground" />
      {:else}
        <Terminal class="h-3 w-3 shrink-0 text-muted-foreground" />
      {/if}
      <span class="shrink-0 font-medium">/{entry.name}</span>
      {#if entry.description}
        <span class="min-w-0 flex-1 truncate text-muted-foreground">{entry.description}</span>
      {:else}
        <span class="flex-1"></span>
      {/if}
      <span class="shrink-0 text-[0.7rem] text-muted-foreground">{note(entry)}</span>
    </Button>
  {:else}
    <p class="px-2.5 py-2 text-xs text-muted-foreground">
      {#if error}
        Could not read the commands: {error}
      {:else if query}
        No command matches “{query}”.
      {:else}
        No commands here.
      {/if}
    </p>
  {/each}
  {#if error && entries.length}
    <p class="px-2.5 py-1.5 text-xs text-destructive">
      Could not read Claude's own commands: {error}
    </p>
  {/if}
</div>
