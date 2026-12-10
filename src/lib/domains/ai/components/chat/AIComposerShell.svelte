<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Button } from '$lib/components/ui/button';
  import { Textarea } from '$lib/components/ui/textarea';
  import ArrowUp from '~icons/fa6-solid/arrow-up';
  import Bolt from '~icons/fa6-solid/bolt';
  import ListOrdered from '~icons/fa6-solid/list-ol';
  import Square from '~icons/fa6-solid/square';
  import { cn } from '$lib/utils.js';

  interface Props {
    value: string;
    onSend: () => void;
    /** Send into the turn that is running now instead of queueing behind it. Only passed where
     *  the provider takes it; offered while `running` with text, as a button and Ctrl/Cmd+Shift+Enter. */
    onSteer?: () => void;
    onStop?: () => void;
    placeholder?: string;
    disabled?: boolean;
    /** Something other than the typed text goes with the message (review comments), so an empty
     *  prompt can still be sent. */
    hasContent?: boolean;
    running?: boolean;
    /** Show the Stop control — "a live run exists", not just "actively streaming".
     *  Defaults to `running`; pass `running || pending` so Stop stays reachable
     *  while a turn is paused on an approval (QA-119). */
    canStop?: boolean;
    submitOn?: 'enter' | 'modifier-enter';
    rows?: number;
    /** Show queue icon on send when running with text */
    queueSend?: boolean;
    sendTitle?: string;
    onModeCycle?: () => void;
    class?: string;
    leading?: Snippet;
    trailing?: Snippet;
    above?: Snippet;
    footer?: Snippet;
    /** Right-aligned status in the control row, e.g. a token counter. */
    meta?: Snippet;
    /** Offered every keydown before the shell's own keys; true means it was handled. */
    onKeyIntercept?: (event: KeyboardEvent) => boolean;
    /** Where the caret is, or null once the prompt loses focus: a menu follows the word at it. */
    onCaretChange?: (caret: number | null) => void;
    /** A menu above the prompt (suggestions); `combobox` wires it to the field for assistive tech. */
    menu?: Snippet;
    combobox?: { open: boolean; listId: string; activeId?: string };
    /** The prompt's own element, for a caller that moves the caret. */
    textareaEl?: HTMLTextAreaElement | null;
    /** Files pasted or dropped on the prompt. Without it the prompt takes only text, as before. */
    onFiles?: (files: File[]) => void;
  }

  let {
    value = $bindable(''),
    onSend,
    onSteer,
    onStop,
    placeholder = 'Type your message...',
    disabled = false,
    hasContent = false,
    running = false,
    canStop = running,
    submitOn = 'modifier-enter',
    rows = 2,
    queueSend = false,
    sendTitle,
    class: className = '',
    leading,
    trailing,
    above,
    footer,
    meta,
    onModeCycle,
    onKeyIntercept,
    onCaretChange,
    menu,
    combobox,
    textareaEl = $bindable(null),
    onFiles,
  }: Props = $props();

  const sendable = $derived(!!value.trim() || hasContent);

  const resolvedSendTitle = $derived(
    sendTitle ??
      (running
        ? sendable
          ? 'Queue message (Ctrl/Cmd+Enter)'
          : 'Stop agent'
        : submitOn === 'modifier-enter'
          ? 'Send (Ctrl/Cmd+Enter)'
          : 'Send (Enter)')
  );

  const canSteer = $derived(running && !!onSteer && sendable && !disabled);

  function reportCaret() {
    onCaretChange?.(textareaEl?.selectionStart ?? null);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (onKeyIntercept?.(event)) return;

    if (event.key === 'Tab' && event.shiftKey) {
      event.preventDefault();
      onModeCycle?.();
      return;
    }

    if (event.key !== 'Enter') return;

    // The other follow-up while a turn runs: into it now, not behind it.
    if (canSteer && event.shiftKey && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      onSteer?.();
      return;
    }

    if (submitOn === 'modifier-enter') {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        onSend();
      }
      return;
    }

    if (!event.shiftKey) {
      event.preventDefault();
      onSend();
    }
  }

  // A paste that carries text stays a text paste: a copied spreadsheet range also brings a picture
  // of itself, and a screenshot or a copied file brings no text.
  function handlePaste(event: ClipboardEvent) {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (!onFiles || files.length === 0 || event.clipboardData?.getData('text/plain')) return;
    event.preventDefault();
    onFiles(files);
  }

  function handleDragOver(event: DragEvent) {
    if (!onFiles || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleDrop(event: DragEvent) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!onFiles || files.length === 0) return;
    event.preventDefault();
    onFiles(files);
  }

  function autoResize() {
    if (!textareaEl) return;
    textareaEl.style.height = 'auto';
    textareaEl.style.height = `${Math.min(textareaEl.scrollHeight, 160)}px`;
  }

  $effect(() => {
    value;
    autoResize();
  });
</script>

<div class={cn('px-4 pt-2 pb-3', className)}>
  <div class="mx-auto w-full max-w-chat">
    {#if above}
      {@render above()}
    {/if}

    <!--
    LM Studio layout: the prompt owns the full width, every control sits on a
    second row underneath, with status and send pinned right.
    -->
    <div
      class="relative rounded-xl border border-border/70 bg-muted/40 px-2.5 py-2 transition-colors focus-within:border-border dark:bg-muted/20"
    >
      {#if menu}
        {@render menu()}
      {/if}

      <Textarea
        bind:ref={textareaEl}
        bind:value
        {rows}
        {placeholder}
        {disabled}
        role={combobox ? 'combobox' : undefined}
        aria-expanded={combobox ? combobox.open : undefined}
        aria-controls={combobox?.open ? combobox.listId : undefined}
        aria-activedescendant={combobox?.open ? combobox.activeId : undefined}
        aria-autocomplete={combobox ? 'list' : undefined}
        onkeydown={handleKeydown}
        onpaste={handlePaste}
        ondragover={handleDragOver}
        ondrop={handleDrop}
        onkeyup={reportCaret}
        onclick={reportCaret}
        onfocus={reportCaret}
        onblur={() => onCaretChange?.(null)}
        oninput={() => {
          autoResize();
          reportCaret();
        }}
        class="max-h-40 min-h-[36px] w-full resize-none border-0 bg-transparent px-1 py-1 text-xs leading-relaxed shadow-none outline-none placeholder:text-muted-foreground/70 focus-visible:ring-0 dark:bg-transparent"
      />

      <div class="mt-1 flex flex-wrap items-center gap-1">
        {#if leading}
          {@render leading()}
        {/if}
        {#if trailing}
          {@render trailing()}
        {/if}

        <div class="ml-auto flex shrink-0 items-center gap-2">
          {#if meta}
            {@render meta()}
          {/if}

          {#if canStop && !sendable && onStop}
            <Button
              type="button"
              onclick={onStop}
              size="icon"
              variant="destructive"
              class="h-8 w-8 rounded-full"
              title="Stop agent"
            >
              <Square class="h-3.5 w-3.5 fill-current" />
            </Button>
          {:else}
            {#if canSteer}
              <Button
                type="button"
                onclick={onSteer}
                size="icon"
                variant="outline"
                class="h-8 w-8 rounded-full"
                title="Steer: send into the running turn now (Ctrl/Cmd+Shift+Enter)"
                aria-label="Steer the running turn"
              >
                <Bolt class="h-3.5 w-3.5" />
              </Button>
            {/if}
            <Button
              type="button"
              onclick={onSend}
              disabled={!sendable || disabled}
              size="icon"
              class="h-8 w-8 rounded-full"
              title={resolvedSendTitle}
            >
              {#if queueSend && running && sendable}
                <ListOrdered class="h-4 w-4" />
              {:else}
                <ArrowUp class="h-4 w-4" />
              {/if}
            </Button>
          {/if}
        </div>
      </div>
    </div>

    {#if footer}
      <div class="mt-2">
        {@render footer()}
      </div>
    {/if}
  </div>
</div>
