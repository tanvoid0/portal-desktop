<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Textarea } from '$lib/components/ui/textarea';
  import { cn } from '$lib/utils';
  import { toast } from '$lib/utils/toast';
  import { reviewComments } from '../state/reviewComments.svelte.js';
  import {
    describeRows,
    excerptOf,
    extendSelection,
    isCommentable,
    parseDiff,
    rowsIn,
    type DiffRow,
    type RowRange,
  } from '../utils/diffLines.js';

  interface Props {
    path: string;
    /** The file's `git diff` text. */
    diff: string;
    /** The folder the thread works in: a comment goes to the composer that sends from it. */
    workspaceRoot: string;
  }

  let { path, diff, workspaceRoot }: Props = $props();

  /** A long diff shows this many rows first; the rest is one click away. */
  const FIRST_ROWS = 1500;

  const rows = $derived(parseDiff(diff));
  let showAll = $state(false);
  const shown = $derived(showAll ? rows : rows.slice(0, FIRST_ROWS));
  const canComment = $derived(workspaceRoot.trim() !== '');

  /** The picked rows and where the pick started. Tied to the diff it was made on: a new diff drops it. */
  let picked = $state<{ diff: string; anchor: number; range: RowRange } | null>(null);
  const selection = $derived(picked && picked.diff === diff ? picked : null);
  const selected = $derived(selection ? rowsIn(rows, selection.range) : []);
  const where = $derived(describeRows(selected));

  let text = $state('');
  let editor = $state<HTMLTextAreaElement | null>(null);

  // The comment box opens under the last picked row; type there at once.
  $effect(() => {
    if (selection && editor) editor.focus();
  });

  function pick(i: number, extend: boolean) {
    if (!isCommentable(rows[i])) return;
    const from = selection;
    picked =
      extend && from
        ? { diff, anchor: from.anchor, range: extendSelection(rows, from.anchor, i) }
        : { diff, anchor: i, range: { from: i, to: i } };
  }

  function cancel() {
    picked = null;
    text = '';
  }

  function add() {
    const body = text.trim();
    if (!selection || !body) return;
    reviewComments.add(workspaceRoot, { path, where, excerpt: excerptOf(selected), text: body });
    toast.success('Review comment added', 'It goes with your next message.');
    cancel();
  }

  function onEditorKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      add();
    }
  }

  /** What a screen reader hears for a row: the buttons hold only gutter numbers and code. */
  function rowLabel(row: DiffRow): string {
    if (row.kind === 'del') return `Removed line ${row.oldLine}: ${row.text}`;
    return `${row.kind === 'add' ? 'Added' : 'Unchanged'} line ${row.newLine}: ${row.text}`;
  }

  const MARK: Partial<Record<DiffRow['kind'], string>> = { add: '+', del: '-' };
  const TONE: Partial<Record<DiffRow['kind'], string>> = {
    add: 'bg-diff-add/10',
    del: 'bg-diff-del/10',
    hunk: 'bg-muted/50 text-muted-foreground',
    meta: 'text-muted-foreground',
    note: 'text-muted-foreground italic',
  };
</script>

<div
  class="max-h-80 overflow-auto font-mono text-xs leading-relaxed"
  role="group"
  aria-label="Changes in {path}"
>
  {#each shown as row, i (i)}
    {#if canComment && isCommentable(row)}
      {@const inRange = !!selection && i >= selection.range.from && i <= selection.range.to}
      <Button
        type="button"
        variant="ghost"
        class={cn(
          'h-auto w-max min-w-full justify-start gap-2 rounded-none px-2 py-0 font-mono text-xs leading-relaxed font-normal',
          TONE[row.kind],
          inRange && 'bg-primary/15 ring-1 ring-primary/40 ring-inset hover:bg-primary/15'
        )}
        aria-pressed={inRange}
        aria-label={rowLabel(row)}
        title="Select this line to comment on it. Shift+click extends the selection."
        onclick={(e: MouseEvent) => pick(i, e.shiftKey)}
      >
        <span class="w-9 shrink-0 text-right text-muted-foreground/70 select-none"
          >{row.oldLine ?? ''}</span
        >
        <span class="w-9 shrink-0 text-right text-muted-foreground/70 select-none"
          >{row.newLine ?? ''}</span
        >
        <span class="w-2 shrink-0 select-none">{MARK[row.kind] ?? ''}</span>
        <span class="whitespace-pre">{row.text}</span>
      </Button>
    {:else}
      <div class={cn('w-max min-w-full px-2 whitespace-pre', TONE[row.kind])}>
        {row.kind === 'ctx' || row.kind === 'add' || row.kind === 'del'
          ? `${MARK[row.kind] ?? ' '}${row.text}`
          : row.text}
      </div>
    {/if}

    {#if selection && i === selection.range.to}
      <div
        class="sticky left-0 my-1 w-[min(100%,34rem)] space-y-2 rounded-md border border-border bg-background p-2 font-sans"
      >
        <p class="text-xs text-muted-foreground">
          Comment on <span class="font-mono">{path}</span>{where ? `, ${where}` : ''}
        </p>
        <Textarea
          bind:ref={editor}
          bind:value={text}
          rows={3}
          class="text-xs"
          placeholder="What should change here?"
          aria-label="Review comment"
          onkeydown={onEditorKey}
        />
        <div class="flex items-center gap-2">
          <Button size="sm" class="h-7 text-xs" onclick={add} disabled={!text.trim()}>
            Add comment
          </Button>
          <Button size="sm" variant="ghost" class="h-7 text-xs" onclick={cancel}>Cancel</Button>
          <span class="ml-auto text-xs text-muted-foreground">Ctrl+Enter adds</span>
        </div>
      </div>
    {/if}
  {/each}

  {#if !showAll && rows.length > FIRST_ROWS}
    <div class="sticky left-0 p-2">
      <Button size="sm" variant="outline" class="h-7 text-xs" onclick={() => (showAll = true)}>
        Show the other {rows.length - FIRST_ROWS} lines
      </Button>
    </div>
  {/if}
</div>
