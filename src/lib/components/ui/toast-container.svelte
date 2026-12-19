<!--
	Toast Container Component
	Renders all active toast notifications
-->

<script lang="ts">
  import { toastStore, toastActions } from '$lib/domains/shared/stores/toastStore';
  import { MAX_VISIBLE_TOASTS, splitToasts } from '$lib/domains/shared/utils/toastStack';
  import { cn } from '$lib/utils';
  import { Button } from './button';
  import Toast from './toast.svelte';

  interface Props {
    position?:
      'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
    class?: string;
  }

  let { position = 'top-right', class: className = '' }: Props = $props();

  // Position configurations. The default is the right end of the 2.5rem app bar row,
  // left of the notifications bell: the breadcrumb is left-aligned and leaves that
  // part empty, while every other spot holds page controls (New Task / New document
  // under the bar, Cancel / Create bottom right, the composer hint at the bottom) that
  // errors which never dismiss themselves would cover. Narrow, and one card at a time.
  const positionConfig = {
    'top-left': 'top-1 left-4',
    'top-center': 'top-1 left-1/2 -translate-x-1/2',
    'top-right': 'top-1 right-12',
    'bottom-left': 'bottom-4 left-4',
    'bottom-center': 'bottom-4 left-1/2 -translate-x-1/2',
    'bottom-right': 'bottom-4 right-4',
  };

  const positionClasses = $derived(positionConfig[position]);

  // One full card is drawn; the rest wait behind a compact row that expands on click.
  // They stay in the store and come back as the newest is dismissed.
  let expanded = $state(false);
  const total = $derived($toastStore.toasts.length);
  const stack = $derived(
    splitToasts($toastStore.toasts, expanded ? Math.max(total, 1) : MAX_VISIBLE_TOASTS)
  );
  $effect(() => {
    if (total <= 1) expanded = false;
  });
</script>

<!-- Toast Container: the box itself never takes a click, only the toasts do -->
<div
  class={cn(
    'toast-stack pointer-events-none fixed z-50 flex w-[min(100vw-2rem,26rem)] flex-col gap-1.5',
    positionClasses,
    className
  )}
  aria-live="polite"
  aria-label="Notifications"
>
  <div class="flex items-start gap-1">
    <div
      class={cn(
        'flex max-w-xs min-w-0 flex-1 flex-col gap-1.5',
        expanded && 'max-h-[50vh] overflow-y-auto'
      )}
    >
      {#each stack.visible as toast (toast.id)}
        <Toast
          id={toast.id}
          title={toast.title}
          description={toast.description}
          variant={toast.type || 'default'}
          duration={toast.duration}
          action={toast.action}
          onClose={() => toastActions.dismiss(toast.id)}
        />
      {/each}
    </div>
    {#if total > 1}
      <div class="pointer-events-auto flex shrink-0 flex-col gap-0.5">
        <Button
          variant="outline"
          size="sm"
          class="h-5 bg-card px-1.5 text-[11px]"
          aria-expanded={expanded}
          onclick={() => (expanded = !expanded)}
        >
          {expanded ? 'Show less' : `${total - 1} more ${total - 1 === 1 ? 'error' : 'errors'}`}
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-5 bg-card px-1.5 text-[11px]"
          onclick={() => toastActions.clear()}
        >
          Dismiss all
        </Button>
      </div>
    {/if}
  </div>
</div>

<style>
  /* A centred dialog (not a sheet) is drawn over the stack, not under it, so a
     toast can never paint over Confirm or Cancel at a small window size. The stack
     is faded and click-through then, and still seen around the dialog's backdrop. */
  :global(
      body:has(
        [data-slot='dialog-content'][data-state='open'],
        [data-slot='alert-dialog-content'][data-state='open']
      )
    )
    .toast-stack {
    z-index: 40 !important;
  }

  /* While a modal dialog or sheet is open the stack stays on screen (an error is
     never hidden) but lets every click through, so the dialog's Confirm / Cancel
     can never sit under a toast. It is also faded so it does not read as clickable
     or hide the dialog's buttons. Both apply only for that time. */
  :global(body:has([role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']))
    .toast-stack {
    opacity: 0.5;
  }

  :global(body:has([role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']))
    .toast-stack,
  :global(body:has([role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']))
    .toast-stack
    :global(*) {
    pointer-events: none;
  }
</style>
