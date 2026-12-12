<!--
	Mounted once, globally, in the app shell. Says on screen when the local
	HTTP/WS port is not the one this build prefers — before this, a taken port was
	one line in the log and nothing else, so Portal looked healthy while no phone,
	paired browser, script or agent could reach it where they were looking.

	Two cases, both worth a word: it moved to another port (phones have to search
	again, a paired browser needs the new address), or it got no port at all,
	which only happens when the port was named explicitly.

	Polled rather than pushed: the daemon binds during Tauri's `setup`, long
	before this webview exists to hear an event.
-->

<script lang="ts">
  import { onMount } from 'svelte';
  import CircleAlert from '~icons/fa6-solid/circle-exclamation';
  import { Alert, AlertDescription, AlertTitle } from '$lib/components/ui/alert';
  import { Button } from '$lib/components/ui/button';
  import { fetchDaemonStatus } from '../api/deviceApi';
  import type { DaemonStatus } from '../types';

  let status = $state<DaemonStatus | null>(null);
  let dismissed = $state(false);

  // A failure to even ask is not worth a second notice: `installFailureToasts`
  // already surfaces a dead backend, and this notice is about a live one.
  onMount(() => {
    void fetchDaemonStatus()
      .then((s) => (status = s))
      .catch(() => {});
  });

  const moved = $derived(
    status !== null && status.port !== null && status.port !== status.requested_port
  );
  const unavailable = $derived(status !== null && status.port === null);
</script>

{#if (moved || unavailable) && !dismissed && status}
  <div class="fixed bottom-4 left-4 z-50 w-[min(calc(100vw-2rem),26rem)]">
    <Alert variant="destructive" class="bg-background shadow-lg">
      <CircleAlert />
      <AlertTitle>
        {#if moved}
          Portal is on port {status.port}
        {:else}
          Port {status.requested_port} is in use
        {/if}
      </AlertTitle>
      <AlertDescription>
        {#if moved}
          <p>
            Another program holds port {status.requested_port}, so Portal took {status.port} instead.
            Phones need to search for it again, and a paired browser needs the new address.
          </p>
        {:else}
          <p>
            Another program holds port {status.requested_port}, so phones, paired browsers and local
            tools cannot reach this Portal. The app itself works as usual.
          </p>
        {/if}
        {#if status.error}
          <p class="text-muted-foreground">{status.error}</p>
        {/if}
        <Button variant="outline" size="sm" class="mt-1" onclick={() => (dismissed = true)}>
          Dismiss
        </Button>
      </AlertDescription>
    </Alert>
  </div>
{/if}
