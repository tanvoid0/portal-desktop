<!--
	Production-ready Toast Notification Component
	Provides consistent toast notifications across the application
-->

<script lang="ts">
  import { cn } from '$lib/utils';
  import { Button } from './button';
  import X from '~icons/fa6-solid/xmark';
  import CheckCircle from '~icons/fa6-solid/circle-check';
  import AlertCircle from '~icons/fa6-solid/circle-exclamation';
  import Info from '~icons/fa6-solid/circle-info';
  import AlertTriangle from '~icons/fa6-solid/triangle-exclamation';
  import { onMount } from 'svelte';

  interface ToastProps {
    id: string;
    title?: string;
    description?: string;
    variant?: 'default' | 'success' | 'error' | 'warning' | 'info';
    duration?: number;
    action?: {
      label: string;
      onClick: () => void;
    };
    onClose?: () => void;
    class?: string;
  }

  let {
    title,
    description,
    variant = 'default',
    duration = 5000,
    action,
    onClose,
    class: className = '',
  }: ToastProps = $props();
  let isRemoving = $state(false);
  let isVisible = $state(false);

  // Variant configurations - matching alert styling exactly
  const variantConfig = {
    default: {
      icon: Info,
      className: 'bg-card border-border text-card-foreground',
      iconClassName: 'text-muted-foreground',
    },
    success: {
      icon: CheckCircle,
      className: 'bg-card border-border text-card-foreground',
      iconClassName: 'text-green-600 dark:text-green-400',
    },
    error: {
      icon: AlertCircle,
      className: 'bg-card border-border text-card-foreground',
      iconClassName: 'text-destructive',
    },
    warning: {
      icon: AlertTriangle,
      className: 'bg-card border-border text-card-foreground',
      iconClassName: 'text-yellow-600 dark:text-yellow-400',
    },
    info: {
      icon: Info,
      className: 'bg-card border-border text-card-foreground',
      iconClassName: 'text-primary',
    },
  };

  const config = $derived(variantConfig[variant]);
  const Icon = $derived(config.icon);

  // Auto-dismiss functionality. A toast is mounted only while it is drawn (the
  // container holds the older ones back), so its timer starts when it is drawn
  // and is cleared when it is held back again (see onMount's cleanup).
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let removeId: ReturnType<typeof setTimeout> | undefined;

  function startTimer() {
    if (duration > 0) {
      timeoutId = setTimeout(() => {
        dismiss();
      }, duration);
    }
  }

  function pauseTimer() {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }

  function dismiss() {
    isRemoving = true;
    removeId = setTimeout(() => {
      removeId = undefined;
      onClose?.();
    }, 300);
  }

  function handleClose() {
    pauseTimer();
    dismiss();
  }

  // An action is a one-shot: run it, then clear the toast. Otherwise a
  // persistent (duration 0) toast whose action lands on the page already open
  // — e.g. "Review" on /devices — looks like the click did nothing.
  function handleAction() {
    try {
      action?.onClick();
    } finally {
      handleClose();
    }
  }

  onMount(() => {
    // Show toast with animation
    const showId = setTimeout(() => {
      isVisible = true;
    }, 10);

    // Start auto-dismiss
    startTimer();

    return () => {
      clearTimeout(showId);
      pauseTimer();
      // Dismissed but held back before the exit animation finished: finish the
      // removal now, otherwise it would reappear when the stack drains.
      if (removeId) {
        clearTimeout(removeId);
        onClose?.();
      }
    };
  });
</script>

<div
  class={cn(
    'group pointer-events-auto relative flex w-full items-start gap-2 overflow-hidden rounded-lg border px-2.5 py-1.5 text-xs transition-all',
    isVisible ? 'translate-y-0 opacity-100' : '-translate-y-2 opacity-0',
    isRemoving ? '-translate-y-2 opacity-0' : '',
    config.className,
    className
  )}
  role="alert"
  aria-live="assertive"
  aria-atomic="true"
>
  <Icon class={cn('h-4 w-4 flex-shrink-0 translate-y-0.5', config.iconClassName)} />
  <div class="min-w-0 flex-1 space-y-0.5">
    {#if title}
      <div class="text-xs leading-tight font-medium">{title}</div>
    {/if}
    {#if description}
      <!-- Clamped so one long error stays small; hover or focus opens the full text
           (scrolling past 40vh), and the title carries it too. -->
      <div
        class="line-clamp-1 text-xs leading-snug break-words text-muted-foreground group-focus-within:line-clamp-none group-focus-within:max-h-[40vh] group-focus-within:overflow-y-auto group-hover:line-clamp-none group-hover:max-h-[40vh] group-hover:overflow-y-auto"
        title={description}
      >
        {description}
      </div>
    {/if}
  </div>

  {#if action}
    <Button variant="outline" size="sm" onclick={handleAction} class="ml-2 shrink-0">
      {action.label}
    </Button>
  {/if}

  <Button
    variant="ghost"
    size="sm"
    onclick={handleClose}
    class={cn(
      '-mr-1 h-6 w-6 shrink-0 p-0 transition-opacity',
      // A toast that never dismisses itself (errors) must show how to dismiss it.
      duration > 0
        ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
        : 'opacity-70 hover:opacity-100'
    )}
    aria-label="Close notification"
  >
    <X class="h-3.5 w-3.5" />
  </Button>

  <!-- Progress bar — CSS-driven so it costs no main-thread work and can't
       outlive the component the way a setInterval handle could. -->
  {#if duration > 0}
    <div class="absolute bottom-0 left-0 h-[2px] w-full overflow-hidden bg-border">
      <div
        class="toast-progress h-full w-full bg-muted-foreground/30"
        style="animation-duration: {duration}ms"
      ></div>
    </div>
  {/if}
</div>

<style>
  .toast-progress {
    transform-origin: left;
    animation-name: toast-progress;
    animation-timing-function: linear;
    animation-fill-mode: forwards;
  }

  @keyframes toast-progress {
    from {
      transform: scaleX(1);
    }
    to {
      transform: scaleX(0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .toast-progress {
      animation: none;
    }
  }
</style>
