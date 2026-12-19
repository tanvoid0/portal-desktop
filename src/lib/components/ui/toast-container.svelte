<!--
	Toast Container Component
	Renders all active toast notifications
-->

<script lang="ts">
  import { toastStore, toastActions } from '$lib/domains/shared/stores/toastStore';
  import { splitToasts } from '$lib/domains/shared/utils/toastStack';
  import { cn } from '$lib/utils';
  import { Button } from './button';
  import Toast from './toast.svelte';

  interface Props {
    position?:
      'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
    class?: string;
  }

  let { position = 'bottom-right', class: className = '' }: Props = $props();

  // Position configurations. The default is the bottom right: the top right is where
  // pages keep their actions (New Task, New document, New key), which a stack of
  // errors that never dismiss themselves would otherwise sit over.
  const positionConfig = {
    'top-left': 'top-4 left-4',
    'top-center': 'top-4 left-1/2 -translate-x-1/2',
    'top-right': 'top-4 right-4',
    'bottom-left': 'bottom-4 left-4',
    'bottom-center': 'bottom-4 left-1/2 -translate-x-1/2',
    'bottom-right': 'bottom-4 right-4',
  };

  const positionClasses = $derived(positionConfig[position]);

  // Only the newest few are drawn so a run of failures cannot grow into a wall;
  // the rest stay in the store and come back as these are dismissed.
  const stack = $derived(splitToasts($toastStore.toasts));
</script>

<!-- Toast Container: the box itself never takes a click, only the toasts do -->
<div
  class={cn(
    'toast-stack pointer-events-none fixed z-50 flex w-full max-w-sm flex-col gap-2',
    positionClasses,
    className
  )}
  aria-live="polite"
  aria-label="Notifications"
>
  {#if stack.hidden > 0}
    <div
      class="pointer-events-auto flex items-center justify-between gap-2 rounded-lg border bg-card py-1 pr-1 pl-3 text-xs text-muted-foreground"
    >
      <span>{stack.hidden} earlier {stack.hidden === 1 ? 'notification' : 'notifications'}</span>
      <Button variant="ghost" size="sm" onclick={() => toastActions.clear()}>
        Dismiss all {stack.hidden + stack.visible.length}
      </Button>
    </div>
  {/if}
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
