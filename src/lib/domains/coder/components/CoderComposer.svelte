<script lang="ts">
  import { Badge } from '$lib/components/ui/badge';
  import { onMount, tick, type Snippet } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';

  import { Button } from '$lib/components/ui/button';

  import Plus from '~icons/fa6-solid/plus';
  import Bot from '~icons/fa6-solid/robot';
  import GitBranch from '~icons/fa6-solid/code-branch';
  import X from '~icons/fa6-solid/xmark';
  import ListOrdered from '~icons/fa6-solid/list-ol';

  import { cn } from '$lib/utils.js';

  import AIComposerShell from '$lib/domains/ai/components/chat/AIComposerShell.svelte';

  import AIContextBar from '$lib/domains/ai/components/AIContextBar.svelte';

  import CoderAgentModeSelector from './CoderAgentModeSelector.svelte';
  import CoderPermissionModeSelector from './CoderPermissionModeSelector.svelte';
  import FileMentionMenu from './FileMentionMenu.svelte';
  import { nextAgentMode } from '../config/agentModes.js';
  import { fileMentionQuery } from '../queries/fileMentionQuery.js';
  import { applyMention, findMention } from '../utils/fileMention.js';
  import { moveIndex } from '../utils/threadPalette.js';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import type { ContextUsage, LlmUsage } from '$lib/domains/ai/types/index.js';
  import { coderService } from '../services/coderService.js';
  import type { PermissionModeOption } from '$lib/domains/agents/generated';
  import type { CoderAgentMode, GitDiffStats } from '../types.js';

  interface Props {
    value: string;

    onSend: () => void;

    onStop?: () => void;

    placeholder?: string;

    disabled?: boolean;

    running?: boolean;

    /** "A live run exists" — defaults to `running`; pass `running || !!pending`
     *  so Stop stays reachable while paused on an approval banner (QA-119). */
    canStop?: boolean;

    /** Mode/permission chips render only when their value and handler are both given. */
    agentMode?: CoderAgentMode;

    effectiveMode?: CoderAgentMode | null;

    onAgentModeChange?: (mode: CoderAgentMode) => void;
    /** The provider's permission modes; none = no chip. */
    permissionModes?: PermissionModeOption[];
    permissionMode?: string;
    onPermissionModeChange?: (mode: string) => void;
    /** Provider-specific model control, rendered after the mode chips. */
    model?: Snippet;
    workspaceRoot: string;

    onToggleChanges?: () => void;

    showChanges?: boolean;

    onToggleGitChanges?: () => void;

    showGitChanges?: boolean;

    pendingChangeCount?: number;

    /** Bumps when agent file changes are refreshed (accept/reject). */

    changesRevision?: string;

    contextUsage?: ContextUsage | null;

    llmUsage?: LlmUsage | null;

    rows?: number;

    queuedMessages?: string[];

    /** Whether a message sent mid-run queues behind it (else it goes straight to the run). */
    queue?: boolean;

    onRemoveQueued?: (index: number) => void;

    class?: string;
  }

  let {
    value = $bindable(''),

    onSend,

    onStop,

    placeholder = 'Send follow-up…',

    disabled = false,

    running = false,

    canStop = running,

    agentMode,

    effectiveMode = null,

    onAgentModeChange,

    permissionModes = [],

    permissionMode,

    onPermissionModeChange,

    model,

    workspaceRoot,

    onToggleChanges,

    showChanges = false,

    onToggleGitChanges,

    showGitChanges = false,

    pendingChangeCount = 0,

    changesRevision = '',

    contextUsage = null,

    llmUsage = null,

    rows = 2,

    queuedMessages = [],

    queue = true,

    onRemoveQueued,

    class: className = '',
  }: Props = $props();

  let gitStats = $state<GitDiffStats | null>(null);

  let wasRunning = $state(false);

  const workspaceName = $derived(
    workspaceRoot.split(/[/\\]/).filter(Boolean).pop() ?? workspaceRoot
  );

  const gitBranch = $derived(gitStats?.branch ?? null);

  const hasGitChanges = $derived(!!gitStats?.hasChanges);

  const hasAgentChanges = $derived(pendingChangeCount > 0);

  const followUpPlaceholder = $derived(
    running
      ? !queue
        ? 'Send follow-up…'
        : queuedMessages.length > 0
          ? `Queue follow-up (${queuedMessages.length} queued)…`
          : agentMode === 'multitask'
            ? 'Queue follow-up… (2+ lines spawns parallel agents)'
            : 'Queue follow-up…'
      : agentMode === 'multitask'
        ? 'One task per line (2+ lines), or paste 2+ GitHub issue URLs…'
        : placeholder
  );

  const queueCount = $derived(queuedMessages.length);

  // `@` file mentions: the word at the caret, and the workspace files that fit it.
  const uid = $props.id();
  const mentionListId = `${uid}-file-mention`;
  let textarea = $state<HTMLTextAreaElement | null>(null);
  let caret = $state<number | null>(null);
  /** Where the `@` was whose menu Esc closed; it stays closed until that mention ends. */
  let dismissedStart = $state<number | null>(null);
  let highlighted = $state(0);
  /** The query the file lookup runs, a beat behind the typing. */
  let lookup = $state('');

  const mention = $derived(disabled || caret === null ? null : findMention(value, caret));
  const mentionQuery = $derived(mention?.query ?? '');
  const mentionOpen = $derived(
    !!mention && !!workspaceRoot.trim() && mention.start !== dismissedStart
  );
  const filesQuery = createQuery(() => ({
    ...fileMentionQuery(workspaceRoot, lookup),
    enabled: mentionOpen,
  }));
  const files = $derived(filesQuery.data ?? []);
  const menuShown = $derived(mentionOpen && (filesQuery.data !== undefined || !!filesQuery.error));
  const active = $derived(Math.min(highlighted, Math.max(files.length - 1, 0)));
  /** The list on screen answers an earlier keystroke, so picking from it could insert the wrong file. */
  const lookupStale = $derived(lookup !== mentionQuery || filesQuery.isPlaceholderData);

  // A beat between keystrokes, so a fast typist runs one lookup and not one per letter.
  $effect(() => {
    const typed = mentionQuery;
    const timer = setTimeout(() => (lookup = typed), 100);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    mentionQuery;
    highlighted = 0;
  });

  $effect(() => {
    if (!mention) dismissedStart = null;
  });

  function pickFile(path: string) {
    if (!mention) return;
    const next = applyMention(value, mention, path);
    value = next.text;
    caret = next.caret;
    void tick().then(() => {
      textarea?.focus();
      textarea?.setSelectionRange(next.caret, next.caret);
    });
  }

  /** The menu's keys, offered before the prompt's own: arrows move, Enter or Tab picks, Esc leaves. */
  function interceptKey(event: KeyboardEvent): boolean {
    if (!menuShown || !mention || event.isComposing) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (!files.length) return false;
        event.preventDefault();
        highlighted = moveIndex(active, event.key === 'ArrowDown' ? 1 : -1, files.length);
        return true;
      case 'Enter':
      case 'Tab':
        if (event.shiftKey || !files.length) return false;
        event.preventDefault();
        if (!lookupStale) pickFile(files[active]);
        return true;
      case 'Escape':
        event.preventDefault();
        dismissedStart = mention.start;
        return true;
      default:
        return false;
    }
  }

  function cycleAgentMode() {
    if (agentMode && onAgentModeChange) onAgentModeChange(nextAgentMode(agentMode));
  }

  onMount(() => {
    void refreshGitStats();
  });

  $effect(() => {
    workspaceRoot;

    void refreshGitStats();
  });

  $effect(() => {
    if (wasRunning && !running) {
      void refreshGitStats();
    }

    wasRunning = running;
  });

  $effect(() => {
    showChanges;

    changesRevision;

    void refreshGitStats();
  });

  async function refreshGitStats() {
    if (!workspaceRoot) {
      gitStats = null;

      return;
    }

    try {
      gitStats = await coderService.getGitDiffStats(workspaceRoot);
    } catch {
      gitStats = null;
    }
  }
</script>

<AIComposerShell
  bind:value
  {onSend}
  {onStop}
  placeholder={followUpPlaceholder}
  {disabled}
  {running}
  {canStop}
  {rows}
  submitOn="modifier-enter"
  queueSend={queue}
  onModeCycle={cycleAgentMode}
  bind:textareaEl={textarea}
  onKeyIntercept={interceptKey}
  onCaretChange={(c) => (caret = c)}
  combobox={{
    open: menuShown,
    listId: mentionListId,
    activeId: menuShown && files.length ? `${mentionListId}-opt-${active}` : undefined,
  }}
  class={className}
>
  {#snippet menu()}
    {#if menuShown}
      <FileMentionMenu
        id={mentionListId}
        {files}
        {active}
        query={mentionQuery}
        error={filesQuery.error ? getErrorMessage(filesQuery.error, 'unknown error') : null}
        onPick={pickFile}
        onHover={(i) => (highlighted = i)}
      />
    {/if}
  {/snippet}

  {#snippet above()}
    {#if (hasAgentChanges && onToggleChanges) || (hasGitChanges && onToggleGitChanges)}
      <div class="mb-2 flex flex-wrap gap-2">
        {#if hasAgentChanges && onToggleChanges}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onclick={onToggleChanges}
            class={cn(
              'h-auto rounded-full px-3 py-1 text-xs font-medium',

              showChanges
                ? 'border-primary/40 bg-primary/10 text-foreground'
                : 'border-border bg-background text-foreground hover:bg-muted/60'
            )}
            title="Review agent file changes"
          >
            <Bot class="h-3.5 w-3.5 text-muted-foreground" />

            <span>Agent changes</span>

            <Badge class="border-0 bg-amber-500 px-1.5 py-0 font-mono text-white">
              {pendingChangeCount}
            </Badge>
          </Button>
        {/if}

        {#if hasGitChanges && onToggleGitChanges}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onclick={onToggleGitChanges}
            class={cn(
              'h-auto rounded-full px-3 py-1 text-xs font-medium',

              showGitChanges
                ? 'border-primary/40 bg-primary/10 text-foreground'
                : 'border-border bg-background text-foreground hover:bg-muted/60'
            )}
            title="Git changes in {gitBranch ?? 'workspace'}"
          >
            <GitBranch class="h-3.5 w-3.5 text-muted-foreground" />

            <span>Git changes</span>

            {#if gitStats && gitStats.additions > 0}
              <span class="font-mono text-diff-add-foreground">
                +{gitStats.additions}
              </span>
            {/if}

            {#if gitStats && gitStats.deletions > 0}
              <span class="font-mono text-diff-del-foreground">
                -{gitStats.deletions}
              </span>
            {/if}
          </Button>
        {/if}
      </div>
    {/if}

    {#if queueCount > 0}
      <div class="mb-2 space-y-1">
        <div class="flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
          <ListOrdered class="h-3 w-3" />

          <span>{queueCount} queued</span>
        </div>

        {#each queuedMessages as msg, i}
          <div
            class="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5 text-xs"
          >
            <span class="min-w-0 flex-1 truncate text-foreground/80">{msg}</span>

            {#if onRemoveQueued}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                class="h-5 w-5 shrink-0"
                title="Remove from queue"
                onclick={() => onRemoveQueued(i)}
              >
                <X class="h-3 w-3" />
              </Button>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/snippet}

  {#snippet leading()}
    <Button
      type="button"
      variant="ghost"
      size="icon"
      class="mb-0.5 h-8 w-8 shrink-0 rounded-full text-muted-foreground hover:bg-muted/80"
      title="Add context"
      {disabled}
    >
      <Plus class="h-4 w-4" />
    </Button>
  {/snippet}

  {#snippet trailing()}
    {#if permissionModes.length > 0 && permissionMode && onPermissionModeChange}
      <CoderPermissionModeSelector
        mode={permissionMode}
        options={permissionModes}
        onModeChange={onPermissionModeChange}
        inert={agentMode === 'ask'}
        {disabled}
      />
    {/if}

    {#if agentMode && onAgentModeChange}
      <CoderAgentModeSelector
        mode={agentMode}
        {effectiveMode}
        onModeChange={onAgentModeChange}
        {disabled}
      />
    {/if}

    {@render model?.()}
  {/snippet}

  {#snippet footer()}
    <div class="flex items-center justify-between gap-3 px-1 text-xs text-muted-foreground">
      <div class="flex min-w-0 items-center gap-3">
        <span
          class="inline-flex max-w-[120px] items-center gap-1 truncate"
          title={gitBranch ?? 'No branch'}
        >
          <GitBranch class="h-3 w-3 shrink-0" />

          <span class="truncate">{gitBranch ?? '—'}</span>
        </span>

        <span
          class="inline-flex max-w-[160px] items-center gap-1 truncate"
          title={workspaceRoot || 'No workspace'}
        >
          <span class="truncate">{workspaceName || 'This PC'}</span>
        </span>

        <span class="truncate">
          Ctrl+Enter · send{agentMode && onAgentModeChange
            ? ' · Shift+Tab · cycle mode'
            : ''}{workspaceRoot.trim() ? ' · @ · mention a file' : ''}
        </span>
      </div>

      <AIContextBar variant="ring" {contextUsage} {llmUsage} />
    </div>
  {/snippet}
</AIComposerShell>
