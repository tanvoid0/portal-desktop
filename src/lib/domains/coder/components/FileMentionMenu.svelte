<!-- The files offered while an `@` is typed in the composer. The prompt keeps focus and the
     keyboard (CoderComposer routes the arrows, Enter, Tab and Esc); this only draws the list. -->
<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import File from '~icons/fa6-solid/file';
  import { splitPath } from '../utils/fileMention';

  interface Props {
    /** DOM id of the list, which the prompt's `aria-controls` points at. */
    id: string;
    files: string[];
    active: number;
    /** What was typed after the `@`, for the empty answer. */
    query: string;
    error?: string | null;
    onPick: (path: string) => void;
    onHover?: (index: number) => void;
  }

  let { id, files, active, query, error = null, onPick, onHover = () => {} }: Props = $props();
</script>

<div
  {id}
  role="listbox"
  aria-label="Files"
  data-file-mention-menu
  class="absolute inset-x-0 bottom-full z-20 mb-1.5 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-md"
>
  {#each files as path, i (path)}
    {@const { name, dir } = splitPath(path)}
    <Button
      id="{id}-opt-{i}"
      type="button"
      variant="ghost"
      role="option"
      aria-selected={i === active}
      tabindex={-1}
      title={path}
      class="h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-xs font-normal {i ===
      active
        ? 'bg-accent text-accent-foreground'
        : ''}"
      onpointerdown={(e) => e.preventDefault()}
      onpointermove={() => onHover(i)}
      onclick={() => onPick(path)}
    >
      <File class="h-3 w-3 shrink-0 text-muted-foreground" />
      <span class="shrink-0 font-medium">{name}</span>
      {#if dir}
        <span class="min-w-0 truncate text-muted-foreground">{dir}</span>
      {/if}
    </Button>
  {:else}
    <p class="px-2.5 py-2 text-xs text-muted-foreground">
      {#if error}
        Could not list the files: {error}
      {:else if query}
        No file matches “{query}”.
      {:else}
        No files in this folder.
      {/if}
    </p>
  {/each}
  {#if error && files.length}
    <p class="px-2.5 py-1.5 text-xs text-destructive">Could not refresh the list: {error}</p>
  {/if}
</div>
