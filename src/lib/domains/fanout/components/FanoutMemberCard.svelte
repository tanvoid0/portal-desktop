<!-- One model's column on the compare page: who it is, how its thread is doing, its branch, the
     three decisions, and the changes it made in its own worktree. The diffs are the Coder's own
     git changes panel, pointed at the copy's worktree. -->
<script lang="ts">
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Card, CardContent } from '$lib/components/ui/card';
  import ProviderLogo from '$lib/components/ui/provider-logo.svelte';
  import CircleNotch from '~icons/fa6-solid/circle-notch';
  import CodeBranch from '~icons/fa6-solid/code-branch';
  import Copy from '~icons/fa6-solid/copy';
  import TriangleAlert from '~icons/fa6-solid/triangle-exclamation';
  import type { BackendInfo } from '$lib/domains/agents/generated/BackendInfo';
  import GitChangesPanel from '$lib/domains/coder/components/GitChangesPanel.svelte';
  import { threadStore } from '$lib/domains/threads/state/threadStore.svelte';
  import { logger } from '$lib/domains/shared/services/logger';
  import { sessionPath } from '$lib/config/agents-tabs';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { toast } from '$lib/utils/toast';
  import type { FanoutMember } from '../generated';
  import { memberBadge, memberLabel, memberParts } from '../utils/fanout';

  interface Props {
    member: FanoutMember;
    backends: readonly BackendInfo[];
    /** This copy's keep or discard is running. */
    busy?: boolean;
    /** Some keep or discard is running: no other one starts until it ends. */
    locked?: boolean;
    /** Another copy is left that "Keep, discard others" would remove. */
    hasOthers?: boolean;
    onKeep?: (member: FanoutMember) => void;
    onKeepOnly?: (member: FanoutMember) => void;
    onDiscard?: (member: FanoutMember) => void;
    /** Discard again after a failed discard: no second confirm. */
    onRetry?: (member: FanoutMember) => void;
  }

  let {
    member,
    backends,
    busy = false,
    locked = false,
    hasOthers = false,
    onKeep = () => {},
    onKeepOnly = () => {},
    onDiscard = () => {},
    onRetry = () => {},
  }: Props = $props();

  // A copy being made or still being worked on is followed live; one that is kept or going away
  // is not (its status chip is its state).
  $effect(() =>
    member.session_id && (member.state === 'starting' || member.state === 'active')
      ? threadStore.subscribe(member.session_id)
      : undefined
  );
  const thread = $derived(member.session_id ? threadStore.view(member.session_id) : null);

  const parts = $derived(memberParts(member, backends));
  const badge = $derived(memberBadge(member.state, !!member.error, thread?.status ?? null));
  const decidable = $derived(member.state === 'active');
  const removable = $derived(member.state === 'active' || member.state === 'starting');
  const showChanges = $derived(member.state !== 'discarding');

  async function copyBranch() {
    try {
      await navigator.clipboard.writeText(member.branch);
      toast.success('Branch name copied', member.branch);
    } catch (e) {
      logger.warn('Copying the branch name failed', { error: e, branch: member.branch });
      toast.error(
        'Could not copy the branch name',
        getErrorMessage(e, 'The clipboard is not available')
      );
    }
  }
</script>

<Card class="min-w-0 gap-3 py-4" aria-busy={busy}>
  <CardContent class="min-w-0 space-y-3">
    <div class="flex min-w-0 flex-wrap items-center gap-2">
      <ProviderLogo id={member.backend_id} class="size-4" />
      <span class="min-w-0 truncate text-sm font-medium" title={memberLabel(member, backends)}>
        {parts.provider}
      </span>
      <Badge variant="outline" class="max-w-full min-w-0 truncate font-normal">{parts.model}</Badge>
      <Badge variant={badge.variant} class="ml-auto" role="status">
        {#if busy}<CircleNotch class="animate-spin" />{/if}
        {badge.label}
      </Badge>
    </div>

    <div class="space-y-1">
      <div class="flex min-w-0 items-center gap-1.5 text-xs">
        <CodeBranch class="size-3.5 shrink-0 text-muted-foreground" />
        <code class="min-w-0 flex-1 truncate font-mono" title={member.branch}>{member.branch}</code>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          class="size-6 shrink-0"
          aria-label={`Copy the branch name of ${memberLabel(member, backends)}`}
          title="Copy the branch name"
          onclick={copyBranch}
        >
          <Copy class="size-3" />
        </Button>
      </div>
      <p class="text-xs text-muted-foreground">
        Nothing is merged for you: merge this branch yourself if you keep it.
      </p>
    </div>

    {#if member.error}
      <div
        class="flex min-w-0 items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        role="alert"
      >
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0" />
        <span class="min-w-0 break-words">{member.error}</span>
      </div>
    {/if}

    <div class="flex flex-wrap gap-2">
      {#if member.session_id}
        <Button
          variant="outline"
          size="sm"
          href={sessionPath(member.backend_id, member.session_id)}
        >
          Open thread
        </Button>
      {/if}
      {#if decidable}
        <Button size="sm" disabled={locked} onclick={() => onKeep(member)}>Keep this one</Button>
        {#if hasOthers}
          <Button
            size="sm"
            variant="secondary"
            disabled={locked}
            onclick={() => onKeepOnly(member)}
          >
            Keep, discard others
          </Button>
        {/if}
      {/if}
      {#if removable}
        <Button size="sm" variant="destructive" disabled={locked} onclick={() => onDiscard(member)}>
          Discard
        </Button>
      {/if}
      {#if member.state === 'discarding'}
        {#if member.error}
          <Button size="sm" variant="destructive" disabled={locked} onclick={() => onRetry(member)}>
            Retry
          </Button>
        {:else}
          <p class="flex items-center gap-2 text-xs text-muted-foreground" role="status">
            <CircleNotch class="size-3.5 animate-spin" />
            Removing this copy…
          </p>
        {/if}
      {/if}
    </div>

    {#if showChanges}
      <div class="max-h-[70vh] min-w-0 overflow-auto rounded-md border border-border p-2">
        <GitChangesPanel threadId={member.session_id} workspaceRoot={member.worktree_path} />
      </div>
    {/if}
  </CardContent>
</Card>
