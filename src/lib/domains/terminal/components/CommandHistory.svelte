<script lang="ts">
  import { commandHistoryStore, type CommandHistoryEntry } from '../stores/commandHistoryStore';
  import { formatCommandOutput } from '../utils/textUtils';
  import {
    formatDuration,
    getDurationColor,
    getDurationBadgeVariant,
    calculateAverageDuration,
  } from '../utils/durationUtils';
  import { getHistoryStatus } from '../utils/historyStatus';
  import * as Dialog from '$lib/components/ui/dialog';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { formatDateTime, formatTime } from '$lib/domains/shared/utils/dateTime';

  interface Props {
    tabId: string;
  }

  let { tabId }: Props = $props();

  let selectedId = $state<string | null>(null);
  let showModal = $state(false);

  // Get reactive history for the current tab
  const tabHistoryStore = $derived(commandHistoryStore.getTabHistoryReactive(tabId));
  let tabHistory = $state<CommandHistoryEntry[]>([]);

  // Subscribe to store to get array
  $effect(() => {
    const unsubscribe = tabHistoryStore.subscribe((entries) => {
      tabHistory = entries;
    });
    return unsubscribe;
  });

  const averageDuration = $derived(calculateAverageDuration(tabHistory));
  // Looked up by id on every change, so an open dialog follows its command (running, then ended).
  const selectedEntry = $derived(tabHistory.find((entry) => entry.id === selectedId) ?? null);

  function showEntryDetails(entry: CommandHistoryEntry) {
    selectedId = entry.id;
    showModal = true;
  }

  function closeModal() {
    // `selectedId` stays: clearing it would show the "no longer in the history" text while the dialog fades out.
    showModal = false;
  }

  function clearHistory() {
    commandHistoryStore.clearHistory(tabId);
  }
</script>

<div class="command-history flex h-full flex-col">
  <!-- Header -->
  <div class="divider-edge-b divider-edge-full flex items-center justify-between gap-2 p-3">
    <!-- In a narrow rail the Avg badge gives way first, then the title; Clear never leaves the edge. -->
    <div class="flex min-w-0 items-center gap-2">
      <h3 class="min-w-0 truncate text-sm font-medium text-foreground">Command History</h3>
      {#if averageDuration > 0}
        <Badge variant="outline" class="min-w-0 shrink text-xs" title="Average duration">
          <span class="truncate">Avg: {formatDuration(averageDuration)}</span>
        </Badge>
      {/if}
    </div>
    <Button
      variant="ghost"
      size="sm"
      onclick={clearHistory}
      class="shrink-0 text-xs text-muted-foreground hover:text-foreground"
      title="Clear history"
    >
      Clear
    </Button>
  </div>

  <!-- History List -->
  <div class="flex-1 overflow-y-auto">
    {#each tabHistory as entry (entry.id)}
      {@const status = getHistoryStatus(entry)}
      <Button
        variant="ghost"
        class="divider-edge-b divider-edge-full h-auto w-full cursor-pointer justify-start p-3 text-left transition-colors hover:bg-accent/50"
        onclick={() => showEntryDetails(entry)}
        onkeydown={(e) => e.key === 'Enter' && showEntryDetails(entry)}
        type="button"
      >
        {@const preview = formatCommandOutput(entry.output, 80)}
        <!-- Button is a nowrap flex row: one column child keeps the output under the command, not beside it. -->
        <div class="flex w-full min-w-0 flex-col gap-2">
          <div class="flex w-full min-w-0 items-start gap-3">
            <div class="flex min-w-0 flex-1 items-center gap-2">
              <span
                class="shrink-0 text-xs {status.color}"
                role="img"
                aria-label={status.label}
                title={status.detail ? `${status.label}: ${status.detail}` : status.label}
              >
                {status.icon}
              </span>
              <code
                class="min-w-0 truncate rounded bg-muted px-2 py-1 font-mono text-sm text-foreground"
                title={entry.command}
              >
                {entry.command}
              </code>
              {#if entry.duration}
                <!-- The variant carries its own legible text colour; a status colour on top of it was green on blue. -->
                <Badge variant={getDurationBadgeVariant(entry.duration)} class="text-xs">
                  {formatDuration(entry.duration)}
                </Badge>
              {/if}
            </div>
            <span
              class="shrink-0 pt-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {formatTime(entry.timestamp, { seconds: true })}
            </span>
          </div>

          {#if preview}
            <div
              class="line-clamp-2 w-full text-xs break-words whitespace-normal text-muted-foreground"
            >
              {preview}
            </div>
          {/if}
        </div>
      </Button>
    {:else}
      <div class="p-6 text-center text-muted-foreground">
        <div class="mb-2 text-4xl">📝</div>
        <div class="text-sm">No commands executed yet</div>
        <div class="mt-1 text-xs">Commands will appear here as you use the terminal</div>
      </div>
    {/each}
  </div>
</div>

<Dialog.Root bind:open={showModal}>
  <Dialog.Content class="mx-4 flex max-h-[80vh] max-w-4xl flex-col bg-background text-foreground">
    {#if selectedEntry}
      {@const status = getHistoryStatus(selectedEntry)}
      <Dialog.Header class="divider-edge-b divider-edge-full">
        <Dialog.Title>Command Details</Dialog.Title>
      </Dialog.Header>

      <div class="flex-1 space-y-4 overflow-y-auto p-4">
        <!-- Command -->
        <div>
          <h3 class="mb-2 text-sm font-medium text-foreground">Command</h3>
          <code class="block rounded bg-muted p-3 font-mono text-sm text-status-success">
            {selectedEntry.command}
          </code>
        </div>

        <!-- Metadata -->
        <div class="grid grid-cols-2 gap-4 text-sm">
          <div>
            <span class="text-muted-foreground">Timestamp:</span>
            <span class="ml-2 text-foreground"
              >{formatDateTime(selectedEntry.timestamp, { seconds: true })}</span
            >
          </div>
          <div>
            <span class="text-muted-foreground">Status:</span>
            <span class="ml-2 {status.color}">
              {status.icon}
              {status.label}
            </span>
            {#if status.detail}
              <p class="mt-1 text-xs text-muted-foreground">{status.detail}</p>
            {/if}
          </div>
          {#if selectedEntry.duration}
            <div>
              <span class="text-muted-foreground">Duration:</span>
              <span class="ml-2 {getDurationColor(selectedEntry.duration)} font-mono">
                {formatDuration(selectedEntry.duration)}
              </span>
            </div>
          {/if}
        </div>

        <!-- Output -->
        <div>
          <h3 class="mb-2 text-sm font-medium text-foreground">Output</h3>
          <pre
            class="overflow-x-auto rounded bg-muted p-3 text-xs whitespace-pre-wrap text-foreground">{selectedEntry.output ||
              '(No output)'}</pre>
        </div>
      </div>

      <div class="divider-edge-t divider-edge-full flex justify-end p-4">
        <Button variant="secondary" onclick={closeModal}>Close</Button>
      </div>
    {:else}
      <!-- The row left the list while this was open (older than the newest 100, or taken back out). -->
      <Dialog.Header class="divider-edge-b divider-edge-full">
        <Dialog.Title>Command Details</Dialog.Title>
      </Dialog.Header>
      <p class="p-4 text-sm text-muted-foreground">This command is no longer in the history.</p>
      <div class="divider-edge-t divider-edge-full flex justify-end p-4">
        <Button variant="secondary" onclick={closeModal}>Close</Button>
      </div>
    {/if}
  </Dialog.Content>
</Dialog.Root>

<style>
  .command-history {
    font-family:
      'Inter',
      -apple-system,
      BlinkMacSystemFont,
      sans-serif;
  }
</style>
