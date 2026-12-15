<script lang="ts">
  import { Badge } from '$lib/components/ui/badge';
  import { onMount, tick, type Snippet } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';

  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';

  import Plus from '~icons/fa6-solid/plus';
  import Bot from '~icons/fa6-solid/robot';
  import GitBranch from '~icons/fa6-solid/code-branch';
  import X from '~icons/fa6-solid/xmark';
  import ListOrdered from '~icons/fa6-solid/list-ol';
  import CommentDots from '~icons/fa6-solid/comment-dots';
  import FileIcon from '~icons/fa6-solid/file';
  import ImageIcon from '~icons/fa6-solid/image';
  import Spinner from '~icons/fa6-solid/spinner';

  import { cn } from '$lib/utils.js';

  import AIComposerShell from '$lib/domains/ai/components/chat/AIComposerShell.svelte';

  import AIContextBar from '$lib/domains/ai/components/AIContextBar.svelte';

  import CoderAgentModeSelector from './CoderAgentModeSelector.svelte';
  import CoderPermissionModeSelector from './CoderPermissionModeSelector.svelte';
  import FileMentionMenu from './FileMentionMenu.svelte';
  import SlashCommandMenu from './SlashCommandMenu.svelte';
  import { nextAgentMode } from '../config/agentModes.js';
  import { fileMentionQuery } from '../queries/fileMentionQuery.js';
  import { slashCommandsQuery } from '../queries/slashCommandsQuery.js';
  import { reviewComments } from '../state/reviewComments.svelte.js';
  import { shortcutBus } from '../state/shortcutBus.svelte.js';
  import {
    composeAttachmentMessage,
    isImageName,
    queuedPreview,
    refuseAttachment,
    type Attachment,
  } from '../utils/attachment.js';
  import { composerHints, hintsLine } from '../utils/composerHints.js';
  import { applyMention, findMention } from '../utils/fileMention.js';
  import { composeReviewMessage } from '../utils/reviewComment.js';
  import {
    APP_COMMANDS,
    cliEntries,
    dropCommand,
    findSlashCommand,
    insertCommand,
    matchCommands,
    type SlashEntry,
  } from '../utils/slashCommand.js';
  import { moveIndex } from '../utils/threadPalette.js';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { formatFileSize } from '$lib/utils/fileSize';
  import { toast } from '$lib/utils/toast';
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

    /** Turns off only the prompt, the attach button and Send, not the mode chips (no project yet). */
    inputDisabled?: boolean;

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

    /** Send into the turn that runs now, where the provider takes it (the queue's other key). */
    onSteer?: () => void;

    /** Whether a `/` also lists Claude's custom commands and skills (a Claude Code thread, which expands them). */
    claudeCommands?: boolean;

    /** What Claude Code itself lists for this thread (`compact`, a plugin's skills): offered after the files' ones. */
    cliCommands?: readonly string[];

    /** Whether the provider takes files with a message (`ProviderCapabilities.attachments`): shows
     *  the attach button and takes files pasted or dropped on the prompt. */
    canAttach?: boolean;

    onRemoveQueued?: (index: number) => void;

    class?: string;
  }

  let {
    value = $bindable(''),

    onSend,

    onStop,

    placeholder = 'Send follow-up…',

    disabled = false,

    inputDisabled = false,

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

    onSteer,

    claudeCommands = false,
    cliCommands = [],

    canAttach = false,

    onRemoveQueued,

    class: className = '',
  }: Props = $props();

  const inputOff = $derived(disabled || inputDisabled);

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
      : agentMode === 'multitask' && !inputOff
        ? 'One task per line (2+ lines), or paste 2+ GitHub issue URLs…'
        : placeholder
  );

  const queueCount = $derived(queuedMessages.length);

  // Comments written on a diff wait here as chips and go out with the next message.
  const reviews = $derived(reviewComments.for(workspaceRoot));

  // Files waiting to go with the next message. Each is saved on this machine as soon as it is
  // added, so a chip without a spinner is a file the agent can read.
  let attached = $state<Attachment[]>([]);
  let picker = $state<HTMLInputElement | null>(null);
  let attachSeq = 0;
  const savedPaths = $derived(attached.flatMap((a) => (a.path ? [a.path] : [])));
  const saving = $derived(attached.some((a) => !a.path));

  // A provider that cannot read them (the launcher moved to another) must not be sent their paths.
  $effect(() => {
    if (!canAttach) attached = [];
  });

  function attach(files: File[]) {
    for (const file of files) {
      const refusal = refuseAttachment(file);
      if (refusal) {
        toast.error(refusal);
        continue;
      }
      const id = `attachment-${++attachSeq}`;
      attached = [
        ...attached,
        { id, name: file.name || 'attachment', size: file.size, path: null },
      ];
      void saveAttachment(id, file);
    }
  }

  async function saveAttachment(id: string, file: File) {
    try {
      const path = await coderService.saveAttachment(file);
      attached = attached.map((a) => (a.id === id ? { ...a, path } : a));
    } catch (e) {
      // Not kept as a chip, so what is on screen is only what will be sent.
      attached = attached.filter((a) => a.id !== id);
      toast.error(
        `Could not attach ${file.name || 'the file'}: ${getErrorMessage(e, 'the request failed')}`
      );
    }
  }

  function onPicked(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    attach(Array.from(input.files ?? []));
    input.value = ''; // so the same file can be picked again
  }

  /** What a send put in the box in place of the attached files, until it is known to have gone. */
  let folded = $state<{ text: string; typed: string; files: Attachment[] } | null>(null);

  /**
   * Puts the review comments in front of what was typed and the attached files after it, in the
   * prompt itself, then lets the page send it, so a page whose send reads the prompt needs no idea
   * they exist. If the page refuses to send, the whole message is still in the box (the attached
   * files come back as chips, below).
   */
  function withExtras(go: () => void): () => void {
    return () => {
      if (saving) {
        toast.error('Still attaching files. Send again in a moment.');
        return;
      }
      if (reviews.length > 0) {
        value = composeReviewMessage(reviews, value);
        reviewComments.clear(workspaceRoot);
      }
      if (savedPaths.length > 0) {
        const typed = value;
        value = composeAttachmentMessage(savedPaths, typed);
        folded = { text: value, typed, files: attached };
        attached = [];
      }
      go();
    };
  }

  // A page that refuses the send ("Select a project first") or whose send fails leaves that text in
  // the box, where the files would be sent as plain text and attached again on top. They come back
  // out of it as chips. While the page works (`disabled`) the box still holds it, and a send that
  // went through has emptied it.
  $effect(() => {
    if (!folded || disabled || value !== folded.text) return;
    value = folded.typed;
    attached = folded.files;
    folded = null;
  });

  // `@` file mentions and `/` commands: the word at the caret, and what fits it. One menu at a
  // time (a mention starts with `@`, a command with `/`).
  const uid = $props.id();
  const mentionListId = `${uid}-file-mention`;
  const slashListId = `${uid}-slash-command`;
  let textarea = $state<HTMLTextAreaElement | null>(null);
  let caret = $state<number | null>(null);
  /** Where the `@` was whose menu Esc closed; it stays closed until that mention ends. */
  let dismissedStart = $state<number | null>(null);
  /** Esc closed the command menu; it stays closed until the `/` word ends. */
  let slashDismissed = $state(false);
  let highlighted = $state(0);
  /** The query the file lookup runs, a beat behind the typing. */
  let lookup = $state('');

  const slash = $derived(inputOff || caret === null ? null : findSlashCommand(value, caret));
  const slashQuery = $derived(slash?.query ?? '');
  /** Claude's own commands come from the folder's `.claude` and the user's, so they need a folder. */
  const wantsClaude = $derived(claudeCommands && !!workspaceRoot.trim());
  /** The app's commands this page can carry out, then the files' (project's first). */
  const appEntries = $derived(
    APP_COMMANDS.filter((c) => !!c.action && shortcutBus.canPerform(c.action))
  );
  // With nothing to offer (a page without the shortcut handler, no Claude folder, no list from
  // Claude Code yet), a message that starts with `/` is just text: no menu, and Esc is left to the prompt.
  const hasCommands = $derived(appEntries.length > 0 || wantsClaude || cliCommands.length > 0);
  const slashOpen = $derived(!!slash && !slashDismissed && hasCommands);
  const commandsQuery = createQuery(() => ({
    ...slashCommandsQuery(workspaceRoot),
    enabled: slashOpen && wantsClaude,
  }));
  const commandHits = $derived.by(() => {
    const known = [...appEntries, ...(commandsQuery.data ?? [])];
    return matchCommands([...known, ...cliEntries(cliCommands, known)], slashQuery);
  });
  // Wait for the folder's commands, so the list does not reshuffle under the arrow keys.
  const commandsReady = $derived(
    !wantsClaude || commandsQuery.data !== undefined || !!commandsQuery.error
  );
  const slashShown = $derived(slashOpen && commandsReady);

  // The footer lists a key only where it does something on this page.
  const hintsText = $derived(
    hintsLine(
      composerHints({
        steer: running && !!onSteer,
        cycleMode: !!agentMode && !!onAgentModeChange,
        mention: !!workspaceRoot.trim(),
        commands: hasCommands,
        model: shortcutBus.canPerform('model'),
        permission: shortcutBus.canPerform('permission'),
      })
    )
  );

  const mention = $derived(inputOff || caret === null ? null : findMention(value, caret));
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
  const menuKind: 'command' | 'file' | null = $derived(
    slashShown ? 'command' : menuShown ? 'file' : null
  );
  const listId = $derived(menuKind === 'command' ? slashListId : mentionListId);
  const itemCount = $derived(menuKind === 'command' ? commandHits.length : files.length);
  const active = $derived(Math.min(highlighted, Math.max(itemCount - 1, 0)));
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
    slashQuery;
    highlighted = 0;
  });

  $effect(() => {
    if (!mention) dismissedStart = null;
  });

  $effect(() => {
    if (!slash) slashDismissed = false;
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

  /**
   * One of this app's commands runs (and leaves the prompt without it, so nothing is sent); a
   * file's command or skill is written into the prompt, for the user to add arguments and send.
   */
  function pickCommand(entry: SlashEntry) {
    if (!slash) return;
    if (entry.source === 'app' && entry.action) {
      const next = dropCommand(value, slash);
      value = next.text;
      caret = next.caret;
      // The text changed under the textarea, which leaves its caret at the end; the page action
      // that follows may or may not take focus away.
      void tick().then(() => textarea?.setSelectionRange(next.caret, next.caret));
      shortcutBus.perform(entry.action);
      return;
    }
    const next = insertCommand(value, slash, entry.name);
    value = next.text;
    caret = next.caret;
    void tick().then(() => {
      textarea?.focus();
      textarea?.setSelectionRange(next.caret, next.caret);
    });
  }

  /** The menu's keys, offered before the prompt's own: arrows move, Enter or Tab picks, Esc leaves. */
  function interceptKey(event: KeyboardEvent): boolean {
    if (!menuKind || event.isComposing) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (!itemCount) return false;
        event.preventDefault();
        highlighted = moveIndex(active, event.key === 'ArrowDown' ? 1 : -1, itemCount);
        return true;
      case 'Enter':
      case 'Tab':
        if (event.shiftKey || !itemCount) return false;
        event.preventDefault();
        if (menuKind === 'command') pickCommand(commandHits[active]);
        else if (!lookupStale) pickFile(files[active]);
        return true;
      case 'Escape':
        event.preventDefault();
        if (menuKind === 'command') slashDismissed = true;
        else if (mention) dismissedStart = mention.start;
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
  onSend={withExtras(onSend)}
  onSteer={onSteer && withExtras(onSteer)}
  hasContent={reviews.length > 0 || savedPaths.length > 0}
  onFiles={canAttach ? attach : undefined}
  {onStop}
  placeholder={followUpPlaceholder}
  disabled={inputOff}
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
    open: menuKind !== null,
    listId,
    activeId: menuKind && itemCount ? `${listId}-opt-${active}` : undefined,
  }}
  class={className}
>
  {#snippet menu()}
    {#if slashShown}
      <SlashCommandMenu
        id={slashListId}
        entries={commandHits}
        {active}
        query={slashQuery}
        error={commandsQuery.error ? getErrorMessage(commandsQuery.error, 'unknown error') : null}
        onPick={pickCommand}
        onHover={(i) => (highlighted = i)}
      />
    {:else if menuShown}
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
            <span class="min-w-0 flex-1 truncate text-foreground/80">{queuedPreview(msg)}</span>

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

    {#if reviews.length > 0}
      <div class="mb-2 space-y-1">
        <div class="flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
          <CommentDots class="h-3 w-3" />

          <span>
            {reviews.length} review {reviews.length === 1 ? 'comment' : 'comments'}, sent with your
            next message
          </span>
        </div>

        {#each reviews as c (c.id)}
          <div
            class="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5 text-xs"
          >
            <span class="min-w-0 flex-1 truncate" title={c.text}>
              <span class="font-mono text-foreground/80">{c.path}</span><span
                class="text-muted-foreground">{c.where ? `, ${c.where}` : ''}</span
              ><span class="text-foreground/80">: {c.text}</span>
            </span>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              class="h-5 w-5 shrink-0"
              title="Remove this review comment"
              aria-label="Remove the review comment on {c.path}"
              onclick={() => reviewComments.remove(workspaceRoot, c.id)}
            >
              <X class="h-3 w-3" />
            </Button>
          </div>
        {/each}
      </div>
    {/if}

    {#if attached.length > 0}
      <div class="mb-2 flex flex-wrap gap-1.5">
        {#each attached as file (file.id)}
          <div
            class="flex max-w-full items-center gap-1.5 rounded-lg border border-border/60 bg-muted/30 py-1 pr-1 pl-2.5 text-xs"
            title={file.name}
          >
            {#if !file.path}
              <Spinner class="h-3 w-3 shrink-0 animate-spin text-muted-foreground" />
            {:else if isImageName(file.name)}
              <ImageIcon class="h-3 w-3 shrink-0 text-muted-foreground" />
            {:else}
              <FileIcon class="h-3 w-3 shrink-0 text-muted-foreground" />
            {/if}

            <span class="max-w-[14rem] min-w-0 truncate text-foreground/80">{file.name}</span>

            <span class="shrink-0 text-muted-foreground">
              {file.path ? formatFileSize(file.size, 1) : 'saving…'}
            </span>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              class="h-5 w-5 shrink-0"
              title="Remove this file"
              aria-label="Remove {file.name}"
              onclick={() => (attached = attached.filter((a) => a.id !== file.id))}
            >
              <X class="h-3 w-3" />
            </Button>
          </div>
        {/each}
      </div>
    {/if}
  {/snippet}

  {#snippet leading()}
    {#if canAttach}
      <!-- The button opens this; files are also taken pasted or dropped on the prompt. -->
      <Input
        type="file"
        multiple
        class="hidden"
        tabindex={-1}
        aria-hidden="true"
        bind:ref={picker}
        onchange={onPicked}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        class="mb-0.5 h-8 w-8 shrink-0 rounded-full text-muted-foreground hover:bg-muted/80"
        title="Attach files (or paste or drop them on the prompt)"
        aria-label="Attach files"
        disabled={inputOff}
        onclick={() => picker?.click()}
      >
        <Plus class="h-4 w-4" />
      </Button>
    {/if}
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
        {#if workspaceRoot}
          <span
            class="inline-flex max-w-[120px] items-center gap-1 truncate"
            title={gitBranch ?? 'No branch'}
          >
            <GitBranch class="h-3 w-3 shrink-0" />

            <span class="truncate">{gitBranch ?? '—'}</span>
          </span>
        {/if}

        <span
          class="inline-flex max-w-[160px] items-center gap-1 truncate"
          title={workspaceRoot || 'No project chosen'}
        >
          <span class="truncate">{workspaceName || 'No project'}</span>
        </span>

        <!-- The title carries the whole line, for a narrow window that cuts it short. -->
        <span class="truncate" title={hintsText}>{hintsText}</span>
      </div>

      <AIContextBar variant="ring" {contextUsage} {llmUsage} />
    </div>
  {/snippet}
</AIComposerShell>
