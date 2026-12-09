<!-- Pod overview: metrics, info, containers, raw metadata -->
<script lang="ts">
  import type { ICloudResource } from '$lib/domains/cloud/core/types';
  import type { ContainerInfo } from '$lib/domains/cloud/providers/gcp/GCPTypes';
  import { Card, CardContent, CardHeader, CardTitle } from '$lib/components/ui/card';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Alert, AlertDescription, AlertTitle } from '$lib/components/ui/alert';
  import MetricsDisplay, {
    type Metrics,
  } from '$lib/domains/cloud/components/MetricsDisplay.svelte';

  interface Props {
    pod: ICloudResource;
    containers: Partial<ContainerInfo>[];
    podMetrics: Metrics | null;
    metricsLoading: boolean;
    metricsError: string | null;
    onRetryMetrics: () => void;
  }
  let { pod, containers, podMetrics, metricsLoading, metricsError, onRetryMetrics }: Props =
    $props();
</script>

{#if metricsError}
  <Alert variant="destructive">
    <AlertTitle>Pod metrics unavailable</AlertTitle>
    <AlertDescription>
      <p class="break-words">{metricsError}</p>
      <Button variant="outline" size="sm" class="mt-2" onclick={onRetryMetrics}>Retry</Button>
    </AlertDescription>
  </Alert>
{:else if podMetrics || metricsLoading}
  <MetricsDisplay metrics={podMetrics} title="Pod Resource Usage" showDetails={true} />
{/if}

<div class="grid grid-cols-1 gap-4 md:grid-cols-2">
  <Card>
    <CardHeader>
      <CardTitle>Pod Information</CardTitle>
    </CardHeader>
    <CardContent class="space-y-2">
      <div class="flex justify-between">
        <span class="text-muted-foreground">Name:</span>
        <span class="font-medium">{pod.name}</span>
      </div>
      <div class="flex justify-between">
        <span class="text-muted-foreground">Namespace:</span>
        <span class="font-medium">{pod.namespace}</span>
      </div>
      <div class="flex justify-between">
        <span class="text-muted-foreground">Status:</span>
        <Badge variant={pod.status === 'running' ? 'default' : 'secondary'}>
          {pod.status}
        </Badge>
      </div>
      <div class="flex justify-between">
        <span class="text-muted-foreground">Age:</span>
        <span class="font-medium">{pod.metadata?.age || 'N/A'}</span>
      </div>
      <div class="flex justify-between">
        <span class="text-muted-foreground">Restarts:</span>
        <span class="font-medium">{pod.metadata?.restarts || 0}</span>
      </div>
      {#if pod.metadata?.ip}
        <div class="flex justify-between">
          <span class="text-muted-foreground">Pod IP:</span>
          <span class="font-medium">{pod.metadata.ip}</span>
        </div>
      {/if}
      {#if pod.metadata?.node}
        <div class="flex justify-between">
          <span class="text-muted-foreground">Node:</span>
          <span class="font-medium">{pod.metadata.node}</span>
        </div>
      {/if}
    </CardContent>
  </Card>

  <Card>
    <CardHeader>
      <CardTitle>Containers</CardTitle>
    </CardHeader>
    <CardContent>
      {#if containers.length > 0}
        <div class="space-y-3">
          {#each containers as container}
            <div class="rounded-lg border p-3">
              <div class="mb-2 flex items-center justify-between">
                <span class="font-medium">{container.name || container}</span>
                {#if container.ready !== undefined}
                  <Badge variant={container.ready ? 'default' : 'secondary'}>
                    {container.ready ? 'Ready' : 'Not Ready'}
                  </Badge>
                {/if}
              </div>
              {#if container.image}
                <p class="text-sm text-muted-foreground">
                  Image: {container.image}
                </p>
              {/if}
              {#if container.restart_count !== undefined}
                <p class="text-sm text-muted-foreground">
                  Restarts: {container.restart_count}
                </p>
              {/if}
            </div>
          {/each}
        </div>
      {:else}
        <p class="text-muted-foreground">No container information available</p>
      {/if}
    </CardContent>
  </Card>
</div>

{#if pod.metadata && Object.keys(pod.metadata).length > 0}
  <Card>
    <CardHeader>
      <CardTitle>Metadata</CardTitle>
    </CardHeader>
    <CardContent>
      <pre class="overflow-auto rounded-lg bg-muted p-4 text-xs">{JSON.stringify(
          pod.metadata,
          null,
          2
        )}</pre>
    </CardContent>
  </Card>
{/if}
