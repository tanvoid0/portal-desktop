<!--
  Settings › AI › Agent CLIs — whether each agent CLI Portal can drive is installed, which version
  it is, and whether it is signed in. The answers come from `--version` and the like (no model
  call), so the page can refetch freely; it does on focus, since the user may have just installed
  one or signed in from a terminal.
-->
<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { PageError, PageHeader, PageLoading } from '$lib/components/shell';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Card, CardContent } from '$lib/components/ui/card';
  import { isHiddenBackend } from '$lib/config/agents-tabs';
  import RefreshCw from '~icons/fa6-solid/rotate';
  import { agentBackendStatusQuery } from '../queries/agentsQueries.js';
  import AgentAcpAgents from './AgentAcpAgents.svelte';
  import AgentModelIds from './AgentModelIds.svelte';
  import { CLI_STATE_LABEL, cliState, signInLabel, type CliState } from '../utils/cliStatus.js';

  const query = createQuery(() => ({ ...agentBackendStatusQuery(), refetchOnWindowFocus: true }));

  const clis = $derived((query.data ?? []).filter((s) => !isHiddenBackend(s.id)));

  const BADGE: Record<CliState, 'secondary' | 'destructive' | 'outline'> = {
    ready: 'secondary',
    'signed-out': 'destructive',
    missing: 'outline',
  };
</script>

<div class="space-y-5">
  <PageHeader
    title="Agent CLIs"
    description="The command-line agents Portal can run, and whether each one is ready."
  >
    {#snippet actions()}
      <Button
        variant="outline"
        size="sm"
        class="gap-2"
        disabled={query.isFetching}
        onclick={() => query.refetch()}
      >
        <RefreshCw class="h-3.5 w-3.5 {query.isFetching ? 'animate-spin' : ''}" />
        Refresh
      </Button>
    {/snippet}
  </PageHeader>

  {#if query.isPending}
    <PageLoading message="Checking agent CLIs…" />
  {:else if query.isError}
    <PageError
      title="Could not check the agent CLIs"
      message={query.error instanceof Error ? query.error.message : String(query.error)}
      onRetry={() => query.refetch()}
    />
  {:else}
    <div class="grid gap-3 lg:grid-cols-2">
      {#each clis as cli (cli.id)}
        {@const state = cliState(cli)}
        <Card>
          <CardContent class="space-y-3 py-4">
            <div class="flex items-center justify-between gap-3">
              <h3 class="min-w-0 truncate text-sm font-semibold">{cli.display_name}</h3>
              <Badge variant={BADGE[state]}>{CLI_STATE_LABEL[state]}</Badge>
            </div>

            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt class="text-muted-foreground">Version</dt>
              <dd class="min-w-0 tabular-nums">
                {cli.version ?? (cli.detected ? 'Unknown' : '—')}
              </dd>

              <dt class="text-muted-foreground">Sign-in</dt>
              <dd class="min-w-0">{signInLabel(cli)}</dd>

              <dt class="text-muted-foreground">Location</dt>
              <dd class="min-w-0 font-mono text-xs break-all" title={cli.path ?? undefined}>
                {cli.path ?? '—'}
              </dd>
            </dl>

            {#if cli.hint}
              <p class="text-xs text-muted-foreground">{cli.hint}</p>
            {/if}

            <AgentModelIds backendId={cli.id} />
          </CardContent>
        </Card>
      {/each}
    </div>
  {/if}

  <AgentAcpAgents />
</div>
