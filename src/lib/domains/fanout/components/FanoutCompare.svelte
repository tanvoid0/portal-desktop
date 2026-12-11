<!-- The compare page of one fan-out: the prompt and where it started from, then each model's copy
     side by side. Keep one (its branch, worktree and thread stay; Portal never merges) and/or
     discard the others. The group is read again every few seconds only while a copy is being made
     or removed; keep and discard answer with the new state themselves. -->
<script lang="ts">
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import * as Alert from '$lib/components/ui/alert';
  import { Button } from '$lib/components/ui/button';
  import { Card, CardContent } from '$lib/components/ui/card';
  import {
    PageContainer,
    PageEmpty,
    PageError,
    PageHeader,
    PageLoading,
  } from '$lib/components/shell';
  import ArrowLeft from '~icons/fa6-solid/arrow-left';
  import TriangleAlert from '~icons/fa6-solid/triangle-exclamation';
  import { agentBackendsQuery } from '$lib/domains/agents/queries/agentsQueries.js';
  import { AI_CODER_PATH } from '$lib/config/ai-tabs';
  import { confirmAction } from '$lib/utils/confirm';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { toast } from '$lib/utils/toast';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { createFanoutMutations, fanoutGroupQuery } from '../queries/fanoutQueries';
  import type { FanoutGroup, FanoutMember } from '../generated';
  import {
    groupUncommittedNotice,
    isGroupDone,
    isGroupGone,
    isLongPrompt,
    memberLabel,
    needsPolling,
    notKept,
    repoName,
    shortSha,
    wideColumns,
  } from '../utils/fanout';
  import FanoutMemberCard from './FanoutMemberCard.svelte';

  interface Props {
    groupId: string;
  }

  let { groupId }: Props = $props();

  const POLL_MS = 5000;
  const client = useQueryClient();

  const backendsQuery = createQuery(agentBackendsQuery);
  const backends = $derived(backendsQuery.data ?? []);

  /** True once a keep or discard left nothing to decide: the group is gone, so it is not read again. */
  let finished = $state(false);
  const groupQuery = createQuery(() => ({
    ...fanoutGroupQuery(groupId),
    enabled: !finished,
    refetchInterval: (query: { state: { data: FanoutGroup | undefined } }) =>
      needsPolling(query.state.data) ? POLL_MS : false,
  }));
  const group = $derived(groupQuery.data ?? null);
  const loadError = $derived(
    groupQuery.error ? getErrorMessage(groupQuery.error, 'The comparison could not be read.') : null
  );

  const members = $derived(group ? [...group.members].sort((a, b) => a.position - b.position) : []);
  const rest = $derived(group ? notKept(group) : []);
  const anyKept = $derived(members.some((m) => m.state === 'kept'));
  const done = $derived(group ? isGroupDone(group) : false);
  const notice = $derived(group ? groupUncommittedNotice(group) : null);

  const { keep, discard } = createFanoutMutations();

  /** The copies whose keep or discard is running; any one running locks every button. */
  let busyIds = $state<string[]>([]);
  const locked = $derived(busyIds.length > 0);
  let actionError = $state<string | null>(null);
  let promptOpen = $state(false);

  /** Runs one keep or discard; `null` back means nothing is left to decide. */
  async function run(ids: string[], failure: string, call: () => Promise<FanoutGroup | null>) {
    if (locked) return;
    busyIds = ids;
    actionError = null;
    let next: FanoutGroup | null;
    try {
      next = await call();
    } catch (e) {
      const message = getErrorMessage(e, 'The request failed.');
      actionError = `${failure}: ${message}`;
      toast.error(failure, message);
      return;
    } finally {
      busyIds = [];
    }
    if (next === null) {
      finished = true;
      // The group is gone: a later visit must not show live buttons from a cached copy of it.
      client.removeQueries({ queryKey: queryKeys.fanout.group(groupId) });
      toast.success('Comparison finished');
      // The user may have left while a slow discard ran; do not pull them back from elsewhere.
      if (page.params.group === groupId) await goto(AI_CODER_PATH);
    }
  }

  function keepOne(member: FanoutMember) {
    void run([member.id], 'Could not keep this copy', () =>
      keep.mutateAsync({ groupId, memberId: member.id })
    );
  }

  async function keepOnly(member: FanoutMember) {
    const others = members.filter((m) => m.id !== member.id && m.state !== 'kept');
    const ok = await confirmAction(
      `Keeps ${memberLabel(member, backends)} and removes the other ${others.length === 1 ? 'copy' : `${others.length} copies`}: their threads, worktrees and branches, with everything they changed. Nothing is merged: the branch ${member.branch} is yours to merge.`,
      'Keep this one and discard the others?',
      { confirmLabel: 'Keep, discard others', destructive: true }
    );
    if (!ok) return;
    void run([member.id, ...others.map((m) => m.id)], 'Could not keep this copy', () =>
      keep.mutateAsync({ groupId, memberId: member.id, discardOthers: true })
    );
  }

  async function discardOne(member: FanoutMember) {
    const ok = await confirmAction(
      `Removes ${memberLabel(member, backends)}: its thread, its worktree and its branch ${member.branch}, with everything it changed. This cannot be undone.`,
      'Discard this copy?',
      { confirmLabel: 'Discard', destructive: true }
    );
    if (ok) retryDiscard(member);
  }

  function retryDiscard(member: FanoutMember) {
    void run([member.id], 'Could not discard this copy', () =>
      discard.mutateAsync({ groupId, memberId: member.id })
    );
  }

  async function discardRest() {
    const ok = await confirmAction(
      anyKept
        ? `Removes every copy that is not kept (${rest.length}): their threads, worktrees and branches, with everything they changed. The kept copy stays. This cannot be undone.`
        : `Removes all ${rest.length} copies: their threads, worktrees and branches, with everything they changed. Nothing is kept. This cannot be undone.`,
      anyKept ? 'Discard the rest?' : 'Discard all?',
      { confirmLabel: anyKept ? 'Discard the rest' : 'Discard all', destructive: true }
    );
    if (!ok) return;
    void run(
      rest.map((m) => m.id),
      'Could not discard the copies',
      () => discard.mutateAsync({ groupId })
    );
  }
</script>

{#snippet backLink()}
  <Button variant="outline" size="sm" href={AI_CODER_PATH}>
    <ArrowLeft class="size-3.5" />
    Back to Code
  </Button>
{/snippet}

<div class="h-full min-h-0 overflow-y-auto">
  <PageContainer variant="full" class="space-y-4 py-4">
    {#if finished}
      <PageLoading message="Comparison finished…" />
    {:else if groupQuery.isPending}
      <PageLoading message="Loading the comparison…" />
    {:else if !group && loadError}
      <div class="space-y-3">
        {#if isGroupGone(loadError)}
          <PageEmpty
            title="This comparison is finished"
            description="Every copy was decided on, or the comparison was removed. A copy you kept is still a branch and a thread."
            actionLabel="Back to Code"
            onAction={() => void goto(AI_CODER_PATH)}
          />
        {:else}
          <PageError
            title="This comparison could not be opened"
            message={loadError}
            onRetry={() => groupQuery.refetch()}
          />
          <div class="flex justify-center">{@render backLink()}</div>
        {/if}
      </div>
    {:else if group}
      <PageHeader title="Compare models" badge={`${members.length} models`}>
        {#snippet actions()}
          {@render backLink()}
          {#if rest.length > 0}
            <Button variant="destructive" size="sm" disabled={locked} onclick={discardRest}>
              {anyKept ? 'Discard the rest' : 'Discard all'}
            </Button>
          {/if}
        {/snippet}
      </PageHeader>

      <Card class="min-w-0 gap-3 py-4">
        <CardContent class="min-w-0 space-y-3">
          <div class="space-y-1">
            <p class="text-xs font-medium text-muted-foreground">Prompt</p>
            <p class="text-sm break-words whitespace-pre-wrap {promptOpen ? '' : 'line-clamp-3'}">
              {group.prompt}
            </p>
            {#if isLongPrompt(group.prompt)}
              <Button
                variant="link"
                size="sm"
                class="h-auto p-0 text-xs"
                aria-expanded={promptOpen}
                onclick={() => (promptOpen = !promptOpen)}
              >
                {promptOpen ? 'Show less' : 'Show all'}
              </Button>
            {/if}
          </div>
          <p class="min-w-0 truncate text-xs text-muted-foreground" title={group.repo_root}>
            {repoName(group.repo_root)} · from {group.base_ref} at {shortSha(group.base_sha)}
          </p>

          {#if notice}
            <Alert.Root>
              <TriangleAlert class="text-amber-500" />
              <Alert.Description>{notice}</Alert.Description>
            </Alert.Root>
          {/if}
          {#if actionError}
            <Alert.Root variant="destructive">
              <TriangleAlert />
              <Alert.Description class="break-words">{actionError}</Alert.Description>
            </Alert.Root>
          {/if}
          {#if loadError}
            <Alert.Root variant="destructive">
              <TriangleAlert />
              <Alert.Description class="break-words">
                The latest state could not be read: {loadError}
              </Alert.Description>
            </Alert.Root>
          {/if}
          {#if done}
            <Alert.Root>
              <Alert.Description>
                Nothing is left to decide. Portal does not merge: merge the kept branch yourself.
              </Alert.Description>
            </Alert.Root>
          {/if}
        </CardContent>
      </Card>

      <div class="grid grid-cols-1 gap-4 md:grid-cols-2 {wideColumns(members.length)}">
        {#each members as member (member.id)}
          <FanoutMemberCard
            {member}
            {backends}
            busy={busyIds.includes(member.id)}
            {locked}
            hasOthers={members.some((m) => m.id !== member.id && m.state !== 'kept')}
            onKeep={keepOne}
            onKeepOnly={keepOnly}
            onDiscard={discardOne}
            onRetry={retryDiscard}
          />
        {/each}
      </div>
    {/if}
  </PageContainer>
</div>
