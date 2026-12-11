<!-- Main panel of the Agents workspace (#546): the launcher when no session
     is focused, a live transcript/timeline + composer when one is. Reuses
     Coder's feed/approval leaves, fed by the thread store (the Timeline tab
     still reads the raw `agent_events`). -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import { goto } from '$app/navigation';
  import { ScrollArea } from '$lib/components/ui/scroll-area/index.js';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import CodeCompare from '~icons/fa6-solid/code-compare';
  import { PageContainer, PageLoading, PageError } from '$lib/components/shell';
  import CoderFeed from '$lib/domains/coder/components/CoderFeed.svelte';
  import ApprovalBanner from '$lib/domains/coder/components/ApprovalBanner.svelte';
  import CoderSessionHeader from '$lib/domains/coder/components/CoderSessionHeader.svelte';
  import CoderComposer from '$lib/domains/coder/components/CoderComposer.svelte';
  import CoderEmptyHero from '$lib/domains/coder/components/CoderEmptyHero.svelte';
  import CoderProjectSelector from '$lib/domains/coder/components/CoderProjectSelector.svelte';
  import ProviderModelPicker from '$lib/domains/coder/components/ProviderModelPicker.svelte';
  import CoderEffortSelector from '$lib/domains/coder/components/CoderEffortSelector.svelte';
  import type { ModelChoice } from '$lib/domains/coder/utils/modelChoices.js';
  import type { ProviderSeed } from '$lib/domains/coder/services/threadActions.js';
  import type { ProviderOption } from '$lib/config/agents-tabs';
  import FanoutInProgress from '$lib/domains/fanout/components/FanoutInProgress.svelte';
  import FanoutLauncher from '$lib/domains/fanout/components/FanoutLauncher.svelte';
  import AgentSessionTimeline from './AgentSessionTimeline.svelte';
  import { capabilitiesQuery, NO_CAPABILITIES } from '$lib/domains/coder/config/capabilities.js';
  import { threadStore } from '$lib/domains/threads/state/threadStore.svelte';
  import { agentRuns } from '../state/agentRuns.svelte.js';
  import { agentBackendsQuery, agentSessionQuery } from '../queries/agentsQueries.js';
  import { groupSessionsByProject } from '../utils/groupSessions.js';
  import {
    canSwitchProvider,
    offersSwitch,
    providerLabel,
    switchConfirmMessage,
    switchTargets,
  } from '../utils/switchProvider.js';
  import {
    contextUsageOf,
    formatThinkingLine,
    limitsDetail,
    limitsSummary,
    limitsToneClass,
  } from '../utils/threadUsage.js';
  import { createProjectsQuery } from '$lib/domains/projects/queries/projectQueries';
  import { createTaskQuery } from '$lib/domains/tasks/queries/taskQueries';
  import { toast } from '$lib/utils/toast';
  import { confirmAction } from '$lib/utils/confirm';
  import { logger } from '$lib/domains/shared/services/logger';
  import { sessionPath } from '$lib/config/agents-tabs';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { canSaveAttachments } from '$lib/domains/coder/utils/attachment.js';
  import { mobileConnection } from '$lib/domains/mobile/connection.svelte';
  import { isMobileShell } from '$lib/domains/mobile/shell';

  const CWD_STORAGE_KEY = 'portal-agents-last-cwd';

  interface Props {
    backendId: string;
    sessionId: string | null;
    initialCwd?: string;
    initialPrompt?: string;
    taskId?: string | null;
    /** Transcript vs timeline; the toggle lives in the AI topbar, owned by AgentsWorkspace. */
    feedView?: 'transcript' | 'timeline';
    onStarted: (id: string) => void;
    /** The providers a new thread can start on; the launcher offers them when there are several. */
    providers?: ProviderOption[];
    /** Hand what is typed, and the model picked, to another provider's launcher. */
    onSwitchProvider?: (provider: string, seed: ProviderSeed) => void;
    /** The model a new run starts on (a provider switch carries it over). */
    initialModel?: string;
  }

  let {
    backendId,
    sessionId,
    initialCwd,
    initialPrompt,
    taskId = null,
    feedView = $bindable('transcript'),
    onStarted,
    providers = [],
    onSwitchProvider,
    initialModel,
  }: Props = $props();

  const backendsQuery = createQuery(agentBackendsQuery);
  const backend = $derived((backendsQuery.data ?? []).find((b) => b.id === backendId));
  const sessionDetailQuery = createQuery(() => ({
    ...agentSessionQuery(sessionId ?? ''),
    enabled: !!sessionId,
  }));

  let starting = $state(false);
  let draft = $state('');
  /** "Compare models…": the same prompt on several models, each in its own worktree. */
  let compareOpen = $state(false);
  // Launch settings for a new run; a started thread keeps its own model, mode and effort.
  let cwd = $state(untrack(() => initialCwd) ?? '');
  let modelName = $state('');
  let launchMode = $state<string | null>(null);
  let launchEffort = $state<string | null>(null);
  /** A model, mode or effort switch the CLI has not answered yet. */
  let switching = $state(false);
  let scrollViewport = $state<HTMLElement | null>(null);
  let pinnedToBottom = $state(true);

  $effect(() => {
    if (sessionId) void agentRuns.attach(sessionId);
  });

  // A fresh session starts on the transcript with an empty composer, not
  // wherever the previously-focused one left off.
  $effect(() => {
    draft = sessionId ? '' : (initialPrompt ?? '');
    if (!sessionId && initialCwd) cwd = initialCwd;
    if (!sessionId && initialModel) modelName = initialModel;
    launchMode = null;
    launchEffort = null;
    feedView = 'transcript';
  });

  const capsQuery = createQuery(() => capabilitiesQuery(backendId));
  const caps = $derived(capsQuery.data ?? NO_CAPABILITIES);
  // The provider takes files, and this device may save one (a paired phone can run agents without
  // being allowed to write for the coder; the desktop is held to no cap).
  const canAttach = $derived(
    caps.attachments &&
      canSaveAttachments(isMobileShell ? (mobileConnection.status?.caps ?? []) : null)
  );
  $effect(() => {
    if (capsQuery.error) toast.error(`Could not read what this agent offers: ${capsQuery.error}`);
  });
  const defaultMode = $derived(caps.permission_modes[0]?.id);
  // `agentRuns.attach` holds the thread subscription; null until the first snapshot lands.
  const thread = $derived(sessionId ? threadStore.view(sessionId) : null);
  // A pending approval pauses the turn: `running` stays false so its buttons are live (QA-110).
  const running = $derived(thread?.status === 'running');
  // The open thread can move to another installed backend, between turns only.
  const switchProviders = $derived(switchTargets(backendsQuery.data ?? [], backendId));
  const offersProviders = $derived(offersSwitch(switchProviders, backendId));
  const canSwitch = $derived(canSwitchProvider(thread));
  const detail = $derived(sessionDetailQuery.data ?? null);
  const title = $derived(detail?.session.title || detail?.session.backend_id || 'Session');
  const ended = $derived(!!sessionId && agentRuns.isEnded(sessionId));
  // The ring beside the composer: how full the window was when the last turn ended.
  const contextUsage = $derived(caps.context_usage && thread ? contextUsageOf(thread.usage) : null);
  // Names the turn that just ended only, so it waits for the thread to be idle.
  const thoughtLine = $derived(
    thread?.status === 'idle' ? formatThinkingLine(thread.usage.thinking_tokens) : null
  );
  // Plan limits as last reported, read against the clock when they change (not on a timer).
  const limits = $derived.by(() => {
    const windows = thread?.usage.rate_limits ?? [];
    const now = Math.floor(Date.now() / 1000);
    const text = limitsSummary(windows, now);
    return text
      ? { text, title: limitsDetail(windows, now), tone: limitsToneClass(windows, now) }
      : null;
  });
  const firstPending = $derived(thread?.approvals[0] ?? null);
  const extraPending = $derived(thread?.approvals.slice(1) ?? []);

  // Project/task chips — same cwd→project matching the sidebar groups by,
  // scoped to just this one session.
  const projectsQuery = createProjectsQuery();
  const projectMatch = $derived.by(() => {
    if (!detail) return null;
    const [group] = groupSessionsByProject([detail.session], projectsQuery.data ?? []);
    return group?.projectId ? { id: group.projectId, label: group.label } : null;
  });
  const taskQuery = createTaskQuery(() => detail?.session.task_id ?? null);

  // Only autoscroll the feed if the user hadn't scrolled away — a high-frequency
  // stream forcing the viewport down every delta is the rough edge CoderPanel
  // has today; don't copy it here.
  $effect(() => {
    const el = scrollViewport;
    if (!el) return;
    const onScroll = () => {
      pinnedToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    };
    el.addEventListener('scroll', onScroll);
    onScroll();
    return () => el.removeEventListener('scroll', onScroll);
  });

  $effect(() => {
    thread?.messages.length;
    thread?.streamingText;
    if (scrollViewport && pinnedToBottom) {
      const el = scrollViewport;
      requestAnimationFrame(() => (el.scrollTop = el.scrollHeight));
    }
  });

  async function handleStart() {
    const prompt = draft.trim();
    if (!prompt) return;
    if (!cwd.trim()) {
      toast.error('Select a project first');
      return;
    }
    starting = true;
    try {
      const id = await agentRuns.start(
        backendId,
        cwd.trim(),
        prompt,
        modelName.trim() || null,
        taskId,
        launchMode,
        launchEffort
      );
      draft = '';
      onStarted(id);
    } catch (e) {
      toast.error(getErrorMessage(e, 'The request failed'));
    } finally {
      starting = false;
    }
  }

  // This backend's model is set here; another provider's takes the draft to its launcher.
  function pickModel(c: ModelChoice) {
    if (c.provider === backendId) modelName = c.model ?? '';
    else
      onSwitchProvider?.(c.provider, {
        cwd,
        prompt: draft,
        model: c.model,
        llmProvider: c.llmProvider,
      });
  }

  // The chip and the picker follow the thread, so a refused switch leaves them as they were.
  async function switchTo(change: (id: string) => Promise<void>) {
    if (!sessionId) return;
    switching = true;
    try {
      await change(sessionId);
    } catch (e) {
      toast.error(getErrorMessage(e, 'The request failed'));
    } finally {
      switching = false;
    }
  }

  // This backend's model changes in place; another backend takes the thread over, after a confirm.
  async function pickForThread(c: ModelChoice) {
    if (c.provider === backendId) return switchTo((id) => agentRuns.setModel(id, c.model));
    const id = sessionId;
    if (!id) return;
    const name = providerLabel(backendsQuery.data ?? [], c.provider);
    const ok = await confirmAction(switchConfirmMessage(name), `Continue on ${name}?`, {
      confirmLabel: `Continue on ${name}`,
      destructive: false,
    });
    if (!ok) return;
    switching = true;
    try {
      await agentRuns.switchProvider(id, c.provider, c.model);
    } catch (e) {
      logger.warn('Switching the thread to another provider failed', {
        error: e,
        threadId: id,
        to: c.provider,
      });
      toast.error(`Could not continue on ${name}`, getErrorMessage(e, 'The request failed'));
      return;
    } finally {
      switching = false;
    }
    // The page is keyed by provider: this link remounts it on the new backend's.
    await goto(sessionPath(c.provider, id), { replaceState: true });
  }

  async function removeQueued(index: number) {
    const queueId = thread?.queue[index]?.queue_id;
    if (!sessionId || !queueId) return;
    try {
      await agentRuns.removeQueued(sessionId, queueId);
    } catch (e) {
      toast.error(getErrorMessage(e, 'The request failed'));
    }
  }

  /** `steer`: into the turn that is running now, not behind it (the other key of a running thread). */
  async function send(steer = false) {
    const id = sessionId;
    const text = draft.trim();
    if (!id || !text) return;
    draft = '';
    try {
      if (ended) {
        const newId = await agentRuns.resume(id, text);
        onStarted(newId);
      } else if (steer) {
        await agentRuns.steerUser(id, text);
      } else {
        await agentRuns.sendUser(id, text);
      }
    } catch (e) {
      if (!draft) draft = text; // keep the message for a retry
      toast.error(getErrorMessage(e, 'The request failed'));
    }
  }
</script>

<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
  {#if !sessionId}
    <div
      class="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-8 [@media(max-height:700px)]:pb-2"
    >
      {#if backendsQuery.isPending}
        <PageLoading message="Loading agent backends…" />
      {:else if backendsQuery.isError}
        <PageError
          message={backendsQuery.error instanceof Error
            ? backendsQuery.error.message
            : 'Failed to load agent backends'}
          onRetry={() => backendsQuery.refetch()}
        />
      {:else}
        <CoderEmptyHero
          provider={backendId}
          title={`Start a ${backend?.display_name ?? 'agent'} session`}
          description={`Describe a task. ${backend?.display_name ?? 'The agent'} explores, edits, and runs commands in the project you pick.`}
        />
        <div class="w-full">
          <PageContainer variant="chat" class="px-0">
            <div class="mb-2 px-4">
              <CoderProjectSelector bind:value={cwd} storageKey={CWD_STORAGE_KEY} />
            </div>
            {#if backend && !backend.available}
              <p class="mb-2 px-4 text-xs text-destructive">
                {backend.display_name} wasn't found on PATH — install it to run this.
              </p>
            {/if}
            <CoderComposer
              bind:value={draft}
              onSend={handleStart}
              rows={3}
              placeholder="What should the agent do?"
              disabled={starting}
              queue={caps.queue}
              permissionModes={caps.permission_modes}
              permissionMode={launchMode ?? defaultMode}
              onPermissionModeChange={(m) => (launchMode = m)}
              workspaceRoot={cwd}
              claudeCommands={backendId === 'claude-code'}
              {canAttach}
              class="px-0 pb-0"
            >
              {#snippet model()}
                <!-- A backend takes a typed id too, so the user isn't stuck on its list. -->
                <ProviderModelPicker
                  value={{ provider: backendId, llmProvider: null, model: modelName || null }}
                  providers={onSwitchProvider ? providers : []}
                  disabled={starting}
                  onPick={pickModel}
                />
                <CoderEffortSelector
                  effort={launchEffort}
                  options={caps.efforts}
                  onEffortChange={(e) => (launchEffort = e)}
                  disabled={starting}
                />
                {#if !isMobileShell}
                  <Button
                    variant="ghost"
                    size="sm"
                    class="h-7 gap-1.5 rounded-full border border-border/80 bg-muted/40 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                    title="Run this prompt on several models, each in its own git worktree"
                    disabled={starting}
                    onclick={() => (compareOpen = true)}
                  >
                    <CodeCompare class="size-3" />
                    Compare models…
                  </Button>
                {/if}
              {/snippet}
            </CoderComposer>
            {#if !isMobileShell}
              <FanoutInProgress />
            {/if}
          </PageContainer>
          {#if !isMobileShell}
            <FanoutLauncher bind:open={compareOpen} initialCwd={cwd} initialPrompt={draft} />
          {/if}
        </div>
      {/if}
    </div>
  {:else}
    <CoderSessionHeader
      {title}
      {running}
      statusLabel={ended ? 'Ended' : running ? 'Running' : (detail?.session.status ?? '…')}
      meta={detail
        ? [detail.session.backend_id, thread ? thread.meta.model : detail.session.model]
            .filter(Boolean)
            .join(' · ')
        : undefined}
      costUsd={caps.cost ? (thread?.usage.total_cost_usd ?? null) : null}
      workspaceRoot={detail?.session.cwd ?? ''}
      workspaceName={detail?.session.cwd.split(/[\\/]/).filter(Boolean).pop() ?? ''}
    >
      {#snippet chips()}
        {#if limits}
          <Badge
            variant="outline"
            class="shrink-0 text-xs font-normal tabular-nums {limits.tone}"
            title={limits.title}
          >
            {limits.text}
          </Badge>
        {/if}
        {#if projectMatch}
          <Badge
            variant="outline"
            class="shrink-0 cursor-pointer text-xs hover:bg-accent"
            onclick={() => goto(`/projects/${projectMatch.id}`)}
          >
            {projectMatch.label}
          </Badge>
        {/if}
        {#if taskQuery.data}
          <Badge
            variant="outline"
            class="max-w-[12rem] min-w-0 shrink cursor-pointer truncate text-xs hover:bg-accent"
            onclick={() => goto(`/tasks/${taskQuery.data!.id}`)}
          >
            {taskQuery.data.title}
          </Badge>
        {/if}
      {/snippet}
    </CoderSessionHeader>

    {#if feedView === 'timeline'}
      <ScrollArea class="min-h-0 flex-1">
        <PageContainer variant="chat" class="py-4">
          <AgentSessionTimeline events={detail?.events ?? []} />
        </PageContainer>
      </ScrollArea>
    {:else}
      <ScrollArea class="min-h-0 flex-1" bind:viewportRef={scrollViewport}>
        <PageContainer variant="chat" class="space-y-3 py-4">
          <CoderFeed
            messages={thread?.messages ?? []}
            switches={thread?.switches ?? []}
            streamingText={thread?.streamingText ?? ''}
            {running}
            error={thread?.error}
            pending={firstPending}
            showRemember={caps.remember_rule}
            onDecision={(approve) =>
              firstPending && agentRuns.decide(sessionId ?? '', firstPending.call_id, approve)}
          />
          {#each extraPending as approval (approval.call_id)}
            <ApprovalBanner
              pending={approval}
              showRemember={caps.remember_rule}
              onDecision={(approve) => agentRuns.decide(sessionId ?? '', approval.call_id, approve)}
            />
          {/each}
          {#if thoughtLine}
            <p class="text-xs text-muted-foreground tabular-nums">{thoughtLine}</p>
          {/if}
          {#if thread?.stopping}
            <p class="text-xs text-muted-foreground">Stopping…</p>
          {/if}
        </PageContainer>
      </ScrollArea>
    {/if}

    <div class="shrink-0 bg-gradient-to-t from-background via-background to-transparent pt-2">
      <!-- Per thread, so a file attached in one is not sent from another (the draft resets the same way). -->
      {#key sessionId}
        <CoderComposer
          bind:value={draft}
          onSend={() => send()}
          onSteer={caps.steer && !ended ? () => send(true) : undefined}
          onStop={() => sessionId && void agentRuns.interrupt(sessionId)}
          placeholder={ended ? 'Send a message to resume…' : 'Send a follow-up…'}
          {running}
          canStop={running || !!firstPending}
          queuedMessages={thread?.queue.map((q) => q.text) ?? []}
          onRemoveQueued={removeQueued}
          workspaceRoot={detail?.session.cwd ?? ''}
          queue={caps.queue}
          claudeCommands={backendId === 'claude-code'}
          {canAttach}
          cliCommands={thread?.slashCommands}
          {contextUsage}
          permissionModes={caps.permission_modes}
          permissionMode={thread?.permissionMode ?? defaultMode}
          onPermissionModeChange={(m) => switchTo((id) => agentRuns.setPermissionMode(id, m))}
          class="pt-0"
        >
          {#snippet model()}
            {#if (caps.model_switch || offersProviders) && thread}
              <ProviderModelPicker
                value={{ provider: backendId, llmProvider: null, model: thread.meta.model }}
                providers={switchProviders}
                showModel={caps.model_switch}
                disabled={switching}
                providersDisabled={!canSwitch}
                onPick={pickForThread}
              />
            {/if}
            {#if thread}
              <CoderEffortSelector
                effort={thread.effort}
                options={caps.efforts}
                onEffortChange={(e) => switchTo((id) => agentRuns.setEffort(id, e))}
                disabled={switching}
              />
            {/if}
          {/snippet}
        </CoderComposer>
      {/key}
    </div>
  {/if}
</div>
