<!--
	The desktop UI opened in a browser gets everything from the dev app. While that is not
	running, this says so once, instead of every page failing on its own: in place of the app
	if the page loaded without it, over the app if it went away later. Either way the page
	carries on by itself when the dev app is back. Outside a browser it is just its children.
-->
<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import FaCopy from '~icons/fa6-solid/copy';
  import { Button } from '$lib/components/ui/button';
  import * as AlertDialog from '$lib/components/ui/alert-dialog';
  import LoadingSpinner from '$lib/components/ui/loading-spinner.svelte';
  import ToastContainer from '$lib/components/ui/toast-container.svelte';
  import { backend } from '$lib/backend';
  import { mobileConnection } from '$lib/domains/mobile/connection.svelte';
  import { isMobileShell } from '$lib/host';
  import { themeStore } from '$lib/domains/shared/stores/themeStore';
  import { copyText } from '$lib/domains/shared/utils/clipboard';

  interface Props {
    children: Snippet<[]>;
  }
  let { children }: Props = $props();

  const COMMAND = 'pnpm tauri:dev';
  /**
   * A shorter drop than this (the socket reopening) is not worth interrupting
   * for — and on a fresh load it is how long "not connected yet" is given
   * before it counts as "not running": `mobile_status` reports `connected`
   * only once the `/events` socket is open, which is a round trip away even
   * when the dev app is up and answering.
   */
  const GRACE_MS = 2000;

  // A browser page of the desktop build: its backend is the dev app, over HTTP.
  // The Android thin client has its own /connect screen and is not gated here.
  const inBrowser = backend.kind === 'http' && !isMobileShell;
  /** The app has been up at some point since this page loaded. */
  let started = $state(!inBrowser);
  let lost = $state(false);
  /** The dev app was still down `GRACE_MS` after this page loaded. */
  let knownDown = $state(false);

  onMount(() => {
    if (!inBrowser) return;
    themeStore.initialize(); // the app shell's job, but it is not mounted yet
    void mobileConnection.init();
  });

  $effect(() => {
    if (!inBrowser || !mobileConnection.loaded) return;
    if (mobileConnection.connected) {
      // Nothing is mounted yet, so a reload loses nothing and starts everything clean.
      if (knownDown) return window.location.reload();
      started = true;
      // Refetching is not this component's job: the transport emits one
      // `backend://resynced` when the event socket comes back, and the root
      // layout invalidates every query on it (ADR-0001 Part 3 §5).
      lost = false;
      return;
    }
    // Not connected (yet). Either way it is the same wait: a page that has
    // seen the app says it stopped, one that never has says it is not running.
    // Neither is decided before `GRACE_MS`, or every load of a perfectly good
    // dev app would declare it down and then reload itself when it answered.
    const timer = setTimeout(() => {
      if (started) lost = true;
      else knownDown = true;
    }, GRACE_MS);
    return () => clearTimeout(timer);
  });
</script>

{#snippet command()}
  <div class="flex items-center gap-2 rounded-md border bg-muted px-3 py-1.5 font-mono text-sm">
    <span class="flex-1 select-all">{COMMAND}</span>
    <Button
      variant="ghost"
      size="icon"
      class="size-7"
      aria-label="Copy command"
      onclick={() => copyText(COMMAND)}
    >
      <FaCopy class="size-3.5" />
    </Button>
  </div>
{/snippet}

{#if started}
  {@render children()}
  <AlertDialog.Root open={lost}>
    <AlertDialog.Content escapeKeydownBehavior="ignore">
      <AlertDialog.Header>
        <AlertDialog.Title>Portal's dev app stopped</AlertDialog.Title>
        <AlertDialog.Description>
          If it is rebuilding, this page carries on when it is back. If you closed it, start it
          again:
        </AlertDialog.Description>
      </AlertDialog.Header>
      {@render command()}
      <LoadingSpinner size="sm" text="Waiting for the dev app" class="justify-start" />
    </AlertDialog.Content>
  </AlertDialog.Root>
{:else if knownDown}
  <main class="flex min-h-screen items-center justify-center bg-background p-6">
    <div class="flex w-full max-w-md flex-col gap-4">
      <h1 class="text-xl font-semibold">Portal's dev app isn't running</h1>
      <p class="text-muted-foreground">
        In a browser, Portal gets its data from the dev app. Start it, and this page opens by
        itself:
      </p>
      {@render command()}
      <LoadingSpinner size="sm" text="Waiting for the dev app" class="justify-start" />
    </div>
  </main>
  <ToastContainer class="z-60" />
{/if}
