<script lang="ts">
  import type { ChatMessage, CoderSubAgent } from '../types.js';
  import { buildFeedBlocks, filterFeedBlocks } from '../utils/feedBlocks.js';
  import { feedVerbosity } from '../state/feedVerbosity.svelte.js';
  import CoderUserBlock from './CoderUserBlock.svelte';
  import CoderAssistantBlock from './CoderAssistantBlock.svelte';
  import CoderThoughtBlock from './CoderThoughtBlock.svelte';
  import CoderActivitySummary from './CoderActivitySummary.svelte';
  import ToolCallCard from './ToolCallCard.svelte';
  import CoderSubAgentInline from './CoderSubAgentInline.svelte';
  import CoderSwitchMarker from './CoderSwitchMarker.svelte';
  import type { ProviderSwitch } from '$lib/domains/threads/utils/reducer';
  import ApprovalBanner from './ApprovalBanner.svelte';
  import AskUserCard from './AskUserCard.svelte';
  import type { PendingApproval } from '../types.js';
  import { stripLeakedToolSyntax } from '../utils/leakedToolCall.js';
  import { Button } from '$lib/components/ui/button';
  import {
    provideChatLinkHandler,
    provideChatRunHandler,
  } from '$lib/components/ui/chat-markdown/linkContext.js';
  import { coderSession } from '../state/coderSession.svelte.js';
  import { coderTerminalStore } from '../state/coderTerminalStore.svelte.js';
  import { runUserCommand } from '../services/coderTerminalCoordinator.js';
  import { useCoderWorkspace } from '../state/coderWorkspaceStore.svelte.js';
  import { workspacePathFromHref } from '../utils/linkTarget.js';
  import RotateCcw from '~icons/fa6-solid/rotate-left';

  interface Props {
    messages: ChatMessage[];
    /** Where the thread moved to another provider, as the thread's view records them. */
    switches?: ProviderSwitch[];
    streamingText?: string;
    /** Seconds waited on the current LLM step with no output yet (0 = not waiting). */
    waitingSeconds?: number;
    running?: boolean;
    pending?: PendingApproval | null;
    error?: string | null;
    showRetry?: boolean;
    showSubAgentInline?: boolean;
    subAgents?: CoderSubAgent[];
    coordinatorId?: string;
    workspaceRoot?: string;
    threadId?: string;
    canEdit?: boolean;
    /** Platform is down: approving would resume a turn that cannot run. */
    decisionsDisabled?: boolean;
    /** Forwarded to `ApprovalBanner` — off for callers with no remember-rule
     *  persistence (see QA-112). */
    showRemember?: boolean;
    onEditMessage?: (messageIndex: number, content: string) => void;
    onRetry?: () => void;
    onOpenSubAgent?: (childId: string, coordId: string) => void;
    onCancelSubAgent?: (id: string) => void;
    onCleanupSubAgent?: (id: string) => void;
    onDecision?: (approve: boolean, remember: boolean, editedPattern?: string) => void;
  }

  let {
    messages,
    switches = [],
    streamingText = '',
    waitingSeconds = 0,
    running = false,
    pending = null,
    error = null,
    showRetry = false,
    showSubAgentInline = false,
    subAgents = [],
    coordinatorId = '',
    workspaceRoot = '',
    threadId,
    canEdit = false,
    decisionsDisabled = false,
    showRemember = true,
    onEditMessage,
    onRetry,
    onOpenSubAgent,
    onCancelSubAgent,
    onCleanupSubAgent,
    onDecision,
  }: Props = $props();

  const workspace = useCoderWorkspace();

  /** http(s) -> coder browser; a workspace path -> coder file explorer. */
  provideChatLinkHandler((href) => {
    if (/^https?:\/\//i.test(href)) {
      workspace.openBrowser(href);
      return true;
    }
    const path = workspacePathFromHref(href, workspaceRoot);
    if (path == null) return false;
    workspace.openFile(path);
    return true;
  });

  /** Shell code block "Run" → the thread's terminal tab, so it shows in the sidebar. */
  provideChatRunHandler((command) => {
    if (!threadId) return;
    coderSession.terminalOpen = true;
    const tab = coderTerminalStore.ensureDefault(threadId, workspaceRoot);
    workspace.openTerminal(threadId, tab.id, tab.label);
    void runUserCommand(threadId, workspaceRoot, command);
  });

  const resultsById = $derived.by(() => {
    const map = new Map<string, string>();
    for (const m of messages) {
      if (m.role === 'tool' && m.tool_call_id) {
        map.set(m.tool_call_id, m.content ?? '');
      }
    }
    return map;
  });

  const blocks = $derived(
    filterFeedBlocks(buildFeedBlocks(messages, resultsById, switches), feedVerbosity.value)
  );
  const displayStreamingText = $derived(stripLeakedToolSyntax(streamingText));

  function blockKey(block: (typeof blocks)[number]): string {
    if (block.kind === 'tool') return block.call.id;
    if (block.kind === 'activity') {
      return `activity-${block.tools.map((t) => t.call.id).join('-')}`;
    }
    if (block.kind === 'switch') return `switch-${block.index}`;
    return `${block.kind}-${block.messageIndex}`;
  }
</script>

<div class="space-y-3">
  {#each blocks as block (blockKey(block))}
    {#if block.kind === 'user'}
      <CoderUserBlock
        message={block.message}
        messageIndex={block.messageIndex}
        {canEdit}
        onEdit={onEditMessage}
      />
    {:else if block.kind === 'thought'}
      <CoderThoughtBlock message={block.message} durationMs={block.durationMs} />
    {:else if block.kind === 'assistant'}
      <CoderAssistantBlock message={block.message} responseLatencyMs={block.responseLatencyMs} />
    {:else if block.kind === 'activity'}
      <CoderActivitySummary
        parts={block.parts}
        isRunning={block.isRunning}
        hasFailed={block.hasFailed}
      >
        {#each block.tools as tool (tool.call.id)}
          <ToolCallCard
            call={tool.call}
            result={tool.result}
            {workspaceRoot}
            {threadId}
            {subAgents}
            {coordinatorId}
            {onOpenSubAgent}
            {onCancelSubAgent}
            {onCleanupSubAgent}
            nested={true}
          />
        {/each}
      </CoderActivitySummary>
    {:else if block.kind === 'switch'}
      <CoderSwitchMarker to={block.to} model={block.model} />
    {:else if block.kind === 'tool' && block.call.function.name === 'ask_user'}
      <AskUserCard call={block.call} result={block.result} {threadId} active={running} />
    {:else if block.kind === 'tool'}
      <ToolCallCard
        call={block.call}
        result={block.result}
        {workspaceRoot}
        {threadId}
        {subAgents}
        {coordinatorId}
        {onOpenSubAgent}
        {onCancelSubAgent}
        {onCleanupSubAgent}
      />
    {/if}
  {/each}

  {#if displayStreamingText}
    <CoderAssistantBlock
      message={{ role: 'assistant', content: displayStreamingText }}
      isStreaming={true}
    />
  {/if}

  {#if running && !pending && !displayStreamingText}
    <CoderAssistantBlock
      message={{ role: 'assistant', content: '' }}
      showLoader={true}
      {waitingSeconds}
    />
  {/if}

  {#if showSubAgentInline}
    <CoderSubAgentInline
      {subAgents}
      {coordinatorId}
      onOpen={onOpenSubAgent}
      onCancel={onCancelSubAgent}
      onCleanup={onCleanupSubAgent}
    />
  {/if}

  {#if pending && onDecision}
    <ApprovalBanner {pending} busy={running || decisionsDisabled} {showRemember} {onDecision} />
  {/if}

  {#if showRetry && !running}
    {#if error}
      <div
        class="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
      >
        <span class="flex-1">{error}</span>
        {#if onRetry}
          <Button
            size="sm"
            variant="outline"
            class="h-7 shrink-0 gap-1 border-destructive/40 text-destructive hover:bg-destructive/10"
            onclick={onRetry}
          >
            <RotateCcw class="h-3.5 w-3.5" />
            Retry
          </Button>
        {/if}
      </div>
    {:else}
      <div
        class="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border/60 bg-muted/30 px-4 py-4 text-center"
      >
        <p class="text-xs text-muted-foreground">
          The agent didn't reply. Retry to run the turn again.
        </p>
        {#if onRetry}
          <Button size="sm" variant="outline" class="h-7 gap-1" onclick={onRetry}>
            <RotateCcw class="h-3.5 w-3.5" />
            Retry
          </Button>
        {/if}
      </div>
    {/if}
  {:else if error}
    <div
      class="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
    >
      <span class="flex-1">{error}</span>
    </div>
  {/if}
</div>
