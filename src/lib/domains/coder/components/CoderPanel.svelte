<script lang="ts">
  import { ScrollArea } from '$lib/components/ui/scroll-area/index.js';
  import { coderSession } from '../state/coderSession.svelte.js';
  import { coderWorkspaceStore } from '../state/coderWorkspaceStore.svelte.js';
  import { CoderPanelState } from '../state/coderPanel.svelte.js';
  import { UnifiedThreads } from '../state/unifiedThreads.svelte.js';
  import {
    applyPortalChoice,
    deleteThreadHistory,
    deleteThreadRow,
    isPortalRow,
    rowPath,
    startOnProvider,
  } from '../services/threadActions.js';
  import { PORTAL_PROVIDER } from '$lib/config/agents-tabs';
  import { goto } from '$app/navigation';
  import ProviderModelPicker from './ProviderModelPicker.svelte';
  import type { ModelChoice } from '../utils/modelChoices.js';
  import { createQuery } from '@tanstack/svelte-query';
  import { toast } from '$lib/utils/toast';
  import { capabilitiesQuery, NO_CAPABILITIES } from '../config/capabilities.js';
  import type { CoderThread, PermissionMode } from '../types.js';
  import PlatformStatusBanner from '$lib/domains/ai/components/PlatformStatusBanner.svelte';
  import CoderShell from './CoderShell.svelte';
  import CoderSessionList from './CoderSessionList.svelte';
  import CoderThreadPalette from './CoderThreadPalette.svelte';
  import CoderShortcuts from './CoderShortcuts.svelte';
  import CoderSessionHeader from './CoderSessionHeader.svelte';
  import CoderTopbarActions from './CoderTopbarActions.svelte';
  import CoderEmptyHero from './CoderEmptyHero.svelte';
  import CoderMultitaskBar from './CoderMultitaskBar.svelte';
  import CoderComposer from './CoderComposer.svelte';
  import CoderFeed from './CoderFeed.svelte';
  import CoderWorkspaceSidebar from './CoderWorkspaceSidebar.svelte';
  import CoderWorkspacePanel from './CoderWorkspacePanel.svelte';
  import { aiTopbar } from '$lib/domains/ai/state/aiTopbarStore.svelte.js';
  import PageContainer from '$lib/components/shell/page-container.svelte';

  const p = new CoderPanelState();

  const capsQuery = createQuery(() => capabilitiesQuery(PORTAL_PROVIDER));
  const caps = $derived(capsQuery.data ?? NO_CAPABILITIES);
  $effect(() => {
    if (capsQuery.error)
      toast.error(`Could not read what Portal's coder offers: ${capsQuery.error}`);
  });
  // The one list every provider's threads share; this panel opens only Portal's own in place.
  const unified = new UnifiedThreads(() => p.activeThreadId);

  function openRow(t: CoderThread) {
    p.sessionsPanelOpen = false;
    if (isPortalRow(t)) void p.selectThread(t.id);
    else void goto(rowPath(t));
  }

  // A model of Portal's own sets the next thread's engine; another provider's takes the draft along.
  function pickModel(c: ModelChoice) {
    if (c.provider === PORTAL_PROVIDER) applyPortalChoice(c);
    else
      startOnProvider(c.provider, {
        cwd: coderSession.workspaceRoot,
        prompt: p.input,
        model: c.model,
        llmProvider: c.llmProvider,
      });
  }

  // What a workspace pane opens on: the open session and the folder it runs in.
  const paneTarget = $derived({
    threadId: p.activeThreadId,
    workspaceRoot: p.activeTerminalThread?.workspace_root ?? coderSession.workspaceRoot,
  });

  // Hand the action row to the AI layout's tab bar row — it has the width.
  $effect(() => {
    aiTopbar.actions = topbarActions;
    return () => {
      aiTopbar.actions = null;
    };
  });
</script>

{#snippet topbarActions()}
  <CoderTopbarActions
    thread={p.thread}
    showModel={!p.isEmpty}
    activeThreadId={p.activeThreadId}
    activeTerminalThread={p.activeTerminalThread}
    running={p.running}
    showRetry={p.showRetry}
    platformBlocked={p.platformBlocked}
    canCopyConversation={p.canCopyConversation}
    getConversationText={p.copyText}
  />
{/snippet}

{#snippet sessions()}
  <CoderSessionList
    threads={unified.rows}
    loading={unified.loading || p.sessionsLoading}
    error={unified.error}
    onRetry={unified.retry}
    selectedThreadId={p.activeThreadId}
    runningThreadIds={unified.working}
    pinWorking
    showOverview={unified.overview}
    showRules={p.showSettings}
    onToggleRules={() => (p.showSettings = !p.showSettings)}
    onProjectSelect={p.handleProjectSelect}
    onThreadClick={openRow}
    onCreateNew={p.newSession}
    onDeleteThread={(t) => deleteThreadRow(t)}
    onDeleteThreads={(ts, label, kept) => deleteThreadHistory(ts, label, kept)}
    queuedCountFor={p.queuedCountFor}
    subAgentSummaryFor={(id) => {
      coderSession.runtimeRevision;
      return coderSession.subAgentSummaryFor(id);
    }}
  />
{/snippet}

{#snippet header()}
  <CoderSessionHeader
    title={p.thread?.title || 'New session'}
    subAgent={p.thread?.thread_kind === 'sub-agent' && !!p.parentCoordinatorId}
    running={p.running}
    queuedCount={p.queuedMessages.length}
    bind:workspaceRoot={coderSession.workspaceRoot}
    workspaceName={p.workspaceName}
    onBackToCoordinator={() => void p.backToCoordinator()}
    onProjectSelect={p.handleProjectSelect}
    onProjectsLoaded={p.markProjectsLoaded}
    projectLocked={!!p.thread}
  />
{/snippet}

{#snippet banner()}
  <PlatformStatusBanner blocks="Sending, retry and approvals" />

  {#if caps.sub_agents && p.multitaskMode && p.thread?.thread_kind === 'coordinator'}
    <CoderMultitaskBar
      subAgents={p.subAgents}
      coordinatorId={p.thread.id}
      onOpen={(childId, coordId) => void p.openSubAgent(childId, coordId)}
      onCancel={(id) => void coderSession.cancelSubAgent(id)}
      onCleanupOne={(id) => void coderSession.cleanupSubAgents([id], true)}
      onCleanupAll={() => void coderSession.cleanupSubAgents([], true)}
    />
  {/if}
{/snippet}

{#snippet body()}
  {#if p.isEmpty}
    <div
      class="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-8 [@media(max-height:700px)]:pb-2"
    >
      <!-- The project is the first step: say so, and hold the composer until one is chosen. -->
      <CoderEmptyHero
        title={p.needsProject ? 'Choose a project to start' : undefined}
        description={p.needsProject
          ? 'Pick one from the list above, or use the folder button to browse for it. The agent works inside that folder.'
          : undefined}
      />
      <div class="w-full">
        <PageContainer variant="chat" class="px-0">
          <CoderComposer
            bind:value={p.input}
            onSend={p.send}
            rows={3}
            placeholder={p.platformBlocked
              ? p.blockedPlaceholder
              : p.needsProject
                ? p.needsProjectPlaceholder
                : p.multitaskMode
                  ? 'Ask the coder… (one task per line runs parallel agents)'
                  : 'Ask the coder…'}
            disabled={p.composerDisabled}
            inputDisabled={p.needsProject}
            running={p.running}
            queuedMessages={p.queuedMessages}
            onRemoveQueued={p.removeQueued}
            agentMode={caps.agent_modes ? coderSession.agentMode : undefined}
            effectiveMode={p.effectiveMode}
            onAgentModeChange={caps.agent_modes
              ? (m) => coderSession.changeAgentMode(m)
              : undefined}
            permissionModes={caps.permission_modes}
            permissionMode={coderSession.permissionMode}
            onPermissionModeChange={(m) => coderSession.changePermissionMode(m as PermissionMode)}
            queue={caps.queue}
            workspaceRoot={coderSession.workspaceRoot}
            onToggleChanges={p.openChanges}
            onToggleGitChanges={() => coderWorkspaceStore.openGitChanges()}
            showChanges={p.showChanges}
            showGitChanges={p.showGitChanges}
            pendingChangeCount={p.pendingChangeCount}
            contextUsage={caps.context_usage ? p.contextUsage : null}
            llmUsage={caps.context_usage ? p.llmUsage : null}
            class="px-0 pb-0"
          >
            {#snippet model()}
              <ProviderModelPicker
                value={{
                  provider: PORTAL_PROVIDER,
                  llmProvider: coderSession.selectedBackendProvider,
                  model: coderSession.selectedModel,
                }}
                providers={unified.providers}
                onPick={pickModel}
              />
            {/snippet}
          </CoderComposer>
        </PageContainer>
      </div>
      {#if p.error}
        <div
          class="mt-4 flex max-w-lg items-start gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <span class="flex-1">{p.error}</span>
        </div>
      {/if}
    </div>
  {:else}
    <ScrollArea class="min-h-0 flex-1" bind:viewportRef={p.scrollViewport}>
      <PageContainer variant="chat" class="space-y-3 py-4">
        <CoderFeed
          messages={p.messages}
          streamingText={p.streamingText}
          waitingSeconds={p.waitingSeconds}
          running={p.running}
          pending={p.pending}
          error={p.error}
          showRetry={caps.retry && p.showRetry}
          showRemember={caps.remember_rule}
          showSubAgentInline={caps.sub_agents && p.showSubAgentInline}
          subAgents={p.subAgents}
          coordinatorId={p.thread?.id}
          workspaceRoot={p.workspaceRoot}
          threadId={p.activeThreadId ?? undefined}
          canEdit={caps.edit_rerun && p.canEditMessages}
          onEditMessage={(idx, text) => void coderSession.editMessage(idx, text)}
          onRetry={caps.retry && !p.platformBlocked ? () => coderSession.retry() : undefined}
          decisionsDisabled={p.platformBlocked}
          onOpenSubAgent={(childId, coordId) => void p.openSubAgent(childId, coordId)}
          onCancelSubAgent={(id) => void coderSession.cancelSubAgent(id)}
          onCleanupSubAgent={(id) => void coderSession.cleanupSubAgents([id], true)}
          onDecision={(a, r, d) => coderSession.decide(a, r, d)}
        />
        {#if p.stopping}
          <p class="text-xs text-muted-foreground">Stopping…</p>
        {/if}
        {#if p.decidedNote}
          <p class="text-xs text-muted-foreground">{p.decidedNote}</p>
        {/if}
      </PageContainer>
    </ScrollArea>
  {/if}
{/snippet}

{#snippet composer()}
  <div class="shrink-0 bg-gradient-to-t from-background via-background to-transparent pt-2">
    <CoderComposer
      bind:value={p.input}
      onSend={p.send}
      onStop={() => void coderSession.stop()}
      disabled={p.composerDisabled}
      placeholder={p.platformBlocked ? p.blockedPlaceholder : undefined}
      running={p.running}
      canStop={(p.running || !!p.pending) && !p.stopping}
      queuedMessages={p.queuedMessages}
      onRemoveQueued={p.removeQueued}
      agentMode={caps.agent_modes ? coderSession.agentMode : undefined}
      effectiveMode={p.effectiveMode}
      onAgentModeChange={caps.agent_modes ? (m) => coderSession.changeAgentMode(m) : undefined}
      permissionModes={caps.permission_modes}
      permissionMode={coderSession.permissionMode}
      onPermissionModeChange={(m) => coderSession.changePermissionMode(m as PermissionMode)}
      queue={caps.queue}
      workspaceRoot={coderSession.workspaceRoot}
      onToggleChanges={p.openChanges}
      onToggleGitChanges={() => coderWorkspaceStore.openGitChanges()}
      showChanges={p.showChanges}
      showGitChanges={p.showGitChanges}
      pendingChangeCount={p.pendingChangeCount}
      changesRevision={p.changesRevision}
      contextUsage={caps.context_usage ? p.contextUsage : null}
      llmUsage={caps.context_usage ? p.llmUsage : null}
      class="pt-0"
    />
  </div>
{/snippet}

{#snippet workspacePanel()}
  <CoderWorkspacePanel
    threadId={paneTarget.threadId}
    workspaceRoot={paneTarget.workspaceRoot}
    changes={coderSession.changes}
    onRefreshChanges={() => coderSession.refreshChanges(p.thread?.id)}
    onCommit={() => (p.showCommitDialog = true)}
  />
{/snippet}

{#snippet workspaceSidebar()}
  <CoderWorkspaceSidebar
    threadId={paneTarget.threadId}
    workspaceRoot={paneTarget.workspaceRoot}
    workspaceName={p.workspaceName}
    gitStats={p.gitStats}
    pendingChangeCount={p.pendingChangeCount}
    agentChanges={caps.agent_changes}
    contextUsage={caps.context_usage ? p.contextUsage : null}
    llmUsage={caps.context_usage ? p.llmUsage : null}
    onCommit={() => (p.showCommitDialog = true)}
  />
{/snippet}

<CoderShell
  bind:sessionsOpen={p.sessionsPanelOpen}
  bind:commitOpen={p.showCommitDialog}
  workspaceRoot={p.workspaceRoot}
  adaptiveDock
  onCommitted={() => void p.refreshGitStats()}
  {sessions}
  {header}
  {banner}
  {body}
  composer={p.isEmpty ? undefined : composer}
  workspacePanel={p.showWorkspace ? workspacePanel : undefined}
  {workspaceSidebar}
/>

<CoderShortcuts
  rows={unified.rows}
  selectedId={p.activeThreadId}
  {paneTarget}
  onNewThread={p.newSession}
  onOpen={openRow}
/>

<CoderThreadPalette
  rows={unified.rows}
  selectedId={p.activeThreadId}
  loading={unified.loading}
  error={unified.error}
  onOpen={openRow}
/>
