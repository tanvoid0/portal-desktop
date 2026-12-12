<!-- An agent backend's side of the Code workspace (/ai/coder?provider=<backend>, #546/#725): the
     shared thread list beside a panel that is the launcher when nothing is focused and a live
     transcript when a session is. `focusedId` is local state (what actually
     drives the panel); the URL's `?session=` is kept in sync via
     `replaceState` purely for deep-linking/refresh — like CoderPanel's `?id=`,
     which likewise drives off its own `coderSession.activeThreadId` and only
     mirrors into the URL, never the other way around (a plain
     `$derived(page.url...)` here doesn't reliably re-fire on our own
     `replaceState`, see #635). External navigation (a notification's
     `goto('/ai/coder?provider=claude-code&session=…')` while this page is already open, #662)
     goes the other way, picked up via `afterNavigate` — `replaceState` is
     exempt from the navigation lifecycle, so it never trips that handler and
     can't fight the local writes above. A focused session also gets the Coder
     workspace (git changes, terminal, files, browser) beside its transcript,
     rooted at the session's cwd. A row of another provider is opened by navigating to its link,
     which swaps this panel for that provider's. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { afterNavigate, goto, replaceState } from '$app/navigation';
  import { Button } from '$lib/components/ui/button';
  import { Tabs, TabsList, TabsTrigger } from '$lib/components/ui/tabs';
  import { createQuery } from '@tanstack/svelte-query';
  import { toast } from '$lib/utils/toast';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import CoderSessionList from '$lib/domains/coder/components/CoderSessionList.svelte';
  import CoderThreadPalette from '$lib/domains/coder/components/CoderThreadPalette.svelte';
  import CoderShortcuts from '$lib/domains/coder/components/CoderShortcuts.svelte';
  import PanelRightOpen from '~icons/fa6-solid/table-columns';
  import AgentSessionPanel from './AgentSessionPanel.svelte';
  import CoderWorkspacePanel from '$lib/domains/coder/components/CoderWorkspacePanel.svelte';
  import CoderWorkspaceSidebar from '$lib/domains/coder/components/CoderWorkspaceSidebar.svelte';
  import CoderShell from '$lib/domains/coder/components/CoderShell.svelte';
  import { capabilitiesQuery, NO_CAPABILITIES } from '$lib/domains/coder/config/capabilities.js';
  import { provideCoderWorkspace } from '$lib/domains/coder/state/coderWorkspaceStore.svelte.js';
  import { UnifiedThreads } from '$lib/domains/coder/state/unifiedThreads.svelte.js';
  import {
    deleteThreadHistory,
    deleteThreadRow,
    providerOf,
    rowPath,
    startOnProvider,
  } from '$lib/domains/coder/services/threadActions.js';
  import { sessionPath } from '$lib/config/agents-tabs';
  import { aiTopbar } from '$lib/domains/ai/state/aiTopbarStore.svelte.js';
  import type { CoderThread } from '$lib/domains/coder/types.js';
  import { threadStore } from '$lib/domains/threads/state/threadStore.svelte';
  import { agentRuns } from '../state/agentRuns.svelte.js';
  import { contextUsageOf } from '../utils/threadUsage.js';

  interface Props {
    /** The backend this panel runs: scopes the launcher and the focused-session guard. */
    backendId: string;
  }

  let { backendId }: Props = $props();

  const capsQuery = createQuery(() => capabilitiesQuery(backendId));
  const caps = $derived(capsQuery.data ?? NO_CAPABILITIES);
  let sidebarOpen = $state(false);
  let feedView = $state<'transcript' | 'timeline'>('transcript');
  let prefillCwd = $state<string | undefined>(page.url.searchParams.get('cwd') ?? undefined);
  let prefillPrompt = $state<string | undefined>(undefined);
  let prefillTaskId = $state<string | null>(null);
  let prefillModel = $state<string | undefined>(undefined);
  let focusedId = $state<string | null>(page.url.searchParams.get('session'));
  // The sidebar's Context block, for a provider that reports it (the panel holds the thread's subscription).
  const contextUsage = $derived.by(() => {
    const thread = focusedId ? threadStore.view(focusedId) : null;
    return caps.context_usage && thread ? contextUsageOf(thread.usage) : null;
  });

  // For the global approval stack, which leaves out the session shown here.
  $effect(() => {
    const id = focusedId;
    agentRuns.openSession = id;
    return () => {
      // The next panel may have mounted already.
      if (agentRuns.openSession === id) agentRuns.openSession = null;
    };
  });

  // This tab's own workspace, so Portal-tab coder runs can't touch it. Reset
  // synchronously with the focus change, before the new session renders.
  const coderWorkspaceStore = provideCoderWorkspace();
  let commitOpen = $state(false);

  function focus(sessionId: string | null) {
    if (sessionId !== focusedId) {
      coderWorkspaceStore.openTabs = [];
      coderWorkspaceStore.openChat();
      commitOpen = false;
    }
    focusedId = sessionId;
  }

  function syncUrl(sessionId: string | null) {
    focus(sessionId);
    const url = new URL(page.url.href);
    if (sessionId) url.searchParams.set('session', sessionId);
    else url.searchParams.delete('session');
    url.searchParams.delete('cwd');
    replaceState(url, {});
  }

  // Catches external navigation to a different `?session=` while this page
  // is already mounted (#662) — SvelteKit reuses the component for a
  // same-route `goto`, so the mount-time $state above goes stale otherwise.
  // Skip the initial 'enter' event: the $state initializer already covers
  // it, and onMount's pending-launch handling below may still override it.
  afterNavigate(({ type }) => {
    if (type === 'enter') return;
    focus(page.url.searchParams.get('session'));
  });

  // The one list every provider's threads share. This panel's own backend is the only
  // one it can open in place; the rest are opened by navigating to their link.
  const unified = new UnifiedThreads(() => focusedId);
  const focusedRow = $derived(unified.rows.find((r) => r.id === focusedId));
  const cwd = $derived(focusedRow?.workspace_root ?? '');
  // What a workspace pane opens on: the focused session and its folder.
  const paneTarget = $derived({ threadId: focusedId, workspaceRoot: cwd });
  // A deep link or notification carries only a session id, and a thread can move to another
  // provider while open. If it belongs to another provider than this panel's, go to that one's
  // page, not this backend's launcher. The live view knows a switch before the polled list does.
  $effect(() => {
    if (!focusedRow) return;
    const provider =
      (focusedId && threadStore.view(focusedId)?.meta.provider) || providerOf(focusedRow);
    if (provider !== backendId)
      void goto(sessionPath(provider, focusedRow.id), { replaceState: true });
  });

  $effect(() => {
    if (!cwd && !focusedId) return;
    aiTopbar.actions = topbarActions;
    return () => {
      aiTopbar.actions = null;
    };
  });

  onMount(() => {
    void agentRuns.ensureInit();
    const pending = agentRuns.pendingLaunch;
    if (pending) {
      agentRuns.pendingLaunch = null;
      prefillCwd = pending.cwd ?? prefillCwd;
      prefillPrompt = pending.prompt;
      prefillTaskId = pending.taskId ?? null;
      prefillModel = pending.model;
      syncUrl(null);
    }
  });

  function openRow(t: CoderThread) {
    sidebarOpen = false;
    if (providerOf(t) === backendId) syncUrl(t.id);
    else void goto(rowPath(t));
  }

  function newRun(cwd?: string) {
    sidebarOpen = false;
    prefillCwd = cwd;
    prefillPrompt = undefined;
    prefillTaskId = null;
    prefillModel = undefined;
    syncUrl(null);
  }

  // A deleted focused session leaves an empty launcher, not a transcript that is gone.
  const onAgentRowsDeleted = (ids: string[]) => {
    if (focusedId && ids.includes(focusedId)) syncUrl(null);
  };

  async function endRun() {
    if (!focusedId) return;
    try {
      await agentRuns.cancel(focusedId);
    } catch (e) {
      toast.error(getErrorMessage(e, 'The request failed'));
    }
  }
</script>

{#snippet topbarActions()}
  {#if focusedId && caps.timeline}
    <Tabs value={feedView} onValueChange={(v) => (feedView = v as typeof feedView)}>
      <TabsList class="h-8">
        <TabsTrigger value="transcript" class="px-2.5 text-xs">Transcript</TabsTrigger>
        <TabsTrigger value="timeline" class="px-2.5 text-xs">Timeline</TabsTrigger>
      </TabsList>
    </Tabs>
  {/if}
  {#if focusedId && caps.end_run && !agentRuns.isEnded(focusedId)}
    <Button size="sm" variant="outline" class="h-8" onclick={endRun}>End run</Button>
  {/if}
  {#if cwd}
    <Button
      size="sm"
      variant={coderWorkspaceStore.sidebarOpen ? 'secondary' : 'ghost'}
      class="h-8 gap-1"
      title="Workspace sidebar"
      aria-label="Workspace sidebar"
      onclick={() => {
        coderWorkspaceStore.sidebarOpen = !coderWorkspaceStore.sidebarOpen;
      }}
    >
      <PanelRightOpen class="h-3.5 w-3.5" />
    </Button>
  {/if}
{/snippet}

{#snippet sessions()}
  <CoderSessionList
    threads={unified.rows}
    loading={unified.loading}
    error={unified.error}
    onRetry={unified.retry}
    selectedThreadId={focusedId}
    runningThreadIds={unified.working}
    pinWorking
    showOverview={unified.overview}
    showRulesFooter={caps.remember_rule}
    onThreadClick={openRow}
    onLaunchWorkspace={(t) => newRun(t.workspace_root)}
    onCreateNew={() => newRun()}
    onDeleteThread={(t) => deleteThreadRow(t, onAgentRowsDeleted)}
    onDeleteThreads={(ts, label, kept) => deleteThreadHistory(ts, label, kept, onAgentRowsDeleted)}
  />
{/snippet}

{#snippet body()}
  <AgentSessionPanel
    {backendId}
    sessionId={focusedId}
    initialCwd={prefillCwd}
    initialPrompt={prefillPrompt}
    initialModel={prefillModel}
    taskId={prefillTaskId}
    bind:feedView
    onStarted={(id) => syncUrl(id)}
    providers={unified.providers}
    onSwitchProvider={startOnProvider}
  />
{/snippet}

{#snippet workspacePanel()}
  <CoderWorkspacePanel
    threadId={focusedId}
    workspaceRoot={cwd}
    changes={[]}
    onRefreshChanges={() => {}}
    onCommit={() => (commitOpen = true)}
  />
{/snippet}

{#snippet workspaceSidebar()}
  <CoderWorkspaceSidebar
    threadId={focusedId}
    workspaceRoot={cwd}
    workspaceName={cwd.split(/[\\/]/).filter(Boolean).pop() ?? ''}
    agentChanges={caps.agent_changes}
    {contextUsage}
    onCommit={() => (commitOpen = true)}
  />
{/snippet}

<CoderShell
  adaptiveDock
  bind:sessionsOpen={sidebarOpen}
  bind:commitOpen
  workspaceRoot={cwd}
  {sessions}
  {body}
  workspacePanel={cwd && coderWorkspaceStore.activePanel !== 'chat' ? workspacePanel : undefined}
  workspaceSidebar={cwd ? workspaceSidebar : undefined}
/>

<CoderShortcuts
  rows={unified.rows}
  selectedId={focusedId}
  {paneTarget}
  onNewThread={() => newRun()}
  onOpen={openRow}
/>

<CoderThreadPalette
  rows={unified.rows}
  selectedId={focusedId}
  loading={unified.loading}
  error={unified.error}
  onOpen={openRow}
/>
