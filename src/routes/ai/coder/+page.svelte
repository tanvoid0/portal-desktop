<!-- The one Code page. A thread's provider (Portal's engine or an agent backend) decides which
     body fills the shared frame; it is not a route you pick first:
       /ai/coder?id=<thread>                          a Portal thread
       /ai/coder?provider=<backend>[&session=<id>]    a backend's thread, or a new one on it
       /ai/coder?session=<id>                         a backend thread whose provider is looked up -->
<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { page } from '$app/state';
  import { afterNavigate } from '$app/navigation';
  import { CoderPanel } from '$lib/domains/coder';
  import { coderSession } from '$lib/domains/coder/state/coderSession.svelte.js';
  import AgentsWorkspace from '$lib/domains/agents/components/AgentsWorkspace.svelte';
  import { PageLoading } from '$lib/components/shell';
  import { AI_CODER_PATH } from '$lib/config/ai-tabs';
  import {
    DEFAULT_AGENT_BACKEND,
    PORTAL_PROVIDER,
    providerFromParams,
  } from '$lib/config/agents-tabs';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { threadApi } from '$lib/domains/threads/api/threadApi';

  afterNavigate(async ({ to }) => {
    if (to?.url.pathname !== AI_CODER_PATH) return;
    await coderSession.ensureInit();
    await coderSession.refreshThreads();
  });

  const sessionParam = $derived(page.url.searchParams.get('session'));
  const asked = $derived(providerFromParams(page.url.searchParams));
  // Only a link with a session and no provider needs the list to find out whose it is.
  const lookup = $derived(!asked && !!sessionParam && !page.url.searchParams.has('id'));
  const threads = createQuery(() => ({
    queryKey: queryKeys.threads.list,
    queryFn: () => threadApi.list(),
    enabled: lookup,
  }));

  const provider = $derived.by(() => {
    if (asked) return asked;
    if (!lookup) return PORTAL_PROVIDER;
    if (threads.isPending) return null;
    return threads.data?.find((t) => t.id === sessionParam)?.provider ?? DEFAULT_AGENT_BACKEND;
  });
</script>

<svelte:head>
  <title>Code - Portal Desktop</title>
</svelte:head>

<div class="h-full min-h-0 overflow-hidden">
  {#if provider === null}
    <PageLoading message="Opening session…" />
  {:else if provider === PORTAL_PROVIDER}
    <CoderPanel />
  {:else}
    <!-- A fresh panel per backend, so choosing another one starts on its launcher. -->
    {#key provider}
      <AgentsWorkspace backendId={provider} />
    {/key}
  {/if}
</div>
