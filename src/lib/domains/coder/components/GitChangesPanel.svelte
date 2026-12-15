<script lang="ts">
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import Select from '$lib/components/ui/select.svelte';
  import FileEdit from '~icons/fa6-solid/file-pen';
  import GitCommitHorizontal from '~icons/fa6-solid/code-commit';
  import RefreshCw from '~icons/fa6-solid/rotate';
  import RotateLeft from '~icons/fa6-solid/rotate-left';
  import { queryKeys } from '$lib/domains/shared/query/keys';
  import { formatTime } from '$lib/domains/shared/utils/dateTime';
  import { threadStore } from '$lib/domains/threads/state/threadStore.svelte';
  import { confirmAction } from '$lib/utils/confirm';
  import { toast } from '$lib/utils/toast';
  import { coderService } from '../services/coderService.js';
  import type { RevertResult } from '../generated';
  import DiffView from './DiffView.svelte';

  interface Props {
    threadId?: string | null;
    workspaceRoot: string;
    onCommit?: () => void;
  }

  let { threadId = null, workspaceRoot, onCommit }: Props = $props();

  $effect(() => (threadId ? threadStore.subscribe(threadId) : undefined));
  const view = $derived(threadId ? threadStore.view(threadId) : null);
  const turnOpen = $derived(view?.status === 'running' || view?.status === 'waiting');

  const THIS_TURN = 'turn';
  const options = $derived([
    ...(view?.turns ? [{ value: THIS_TURN, label: 'This turn' }] : []),
    ...(view?.checkpoints ?? [])
      .filter((c) => c.turn !== view?.turns)
      .reverse()
      .map((c) => ({
        value: String(c.turn),
        label: `Turn ${c.turn}, ${formatTime(c.at)}`,
      })),
    { value: 'uncommitted', label: 'Uncommitted' },
    { value: 'base', label: 'vs base branch' },
  ]);

  /** Empty until the user picks. */
  let picked = $state('');
  // A thread with no checkpoints (run in a terminal, or not in git) has no turn to show.
  const source = $derived(
    options.some((o) => o.value === picked)
      ? picked
      : view?.checkpoints.length
        ? THIS_TURN
        : 'uncommitted'
  );
  const ofTurn = $derived(source !== 'uncommitted' && source !== 'base');
  const turn = $derived(source === THIS_TURN ? (view?.turns ?? 0) : Number(source));
  const checkpoint = $derived(ofTurn ? view?.checkpoints.find((c) => c.turn === turn) : undefined);

  const query = createQuery(() => ({
    queryKey: ofTurn
      ? queryKeys.coder.changes('turn', threadId, turn, checkpoint?.end ?? null)
      : queryKeys.coder.changes(source, workspaceRoot),
    queryFn: () =>
      ofTurn
        ? coderService.turnChanges(threadId ?? '', turn)
        : coderService.listGitChanges(workspaceRoot, source === 'base'),
    enabled: ofTurn ? checkpoint != null : workspaceRoot.trim() !== '',
    // A finished turn is two saved trees; everything else is the working tree, which moves.
    staleTime: checkpoint?.end ? Infinity : 0,
  }));
  const changes = $derived(query.data ?? []);
  const loading = $derived(query.isFetching);
  const error = $derived(query.error ? String(query.error) : null);

  const about = $derived(
    source === 'base'
      ? 'Everything on this branch since it left its base branch.'
      : source === 'uncommitted'
        ? 'Working tree changes vs last commit.'
        : 'Everything that changed in the workspace while the turn ran.'
  );

  /** Null until the user opens or closes a file: the first one is open. */
  let opened = $state<Set<string> | null>(null);
  const expanded = $derived(opened ?? new Set(changes.slice(0, 1).map((c) => c.path)));

  function toggle(path: string) {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    opened = next;
  }

  function pick(value: string) {
    picked = value;
    opened = null;
    outcome = null;
  }

  const client = useQueryClient();
  let reverting = $state(false);
  let outcome = $state<RevertResult | null>(null);

  const files = (n: number) => (n === 1 ? '1 file' : `${n} files`);

  async function revert() {
    if (!threadId) return;
    const [id, n] = [threadId, turn];
    const ok = await confirmAction(
      `${files(changes.length)} will be put back as they were before the turn, including anything ` +
        'another program or session changed in them while it ran. Files edited since are left ' +
        'alone. Only files are reverted: the conversation stays.',
      'Revert this turn?',
      { confirmLabel: 'Revert', destructive: true }
    );
    if (!ok) return;
    reverting = true;
    outcome = null;
    try {
      const result = await coderService.revertTurn(id, n);
      outcome = result;
      if (result.reverted.length > 0) toast.success(`Reverted ${files(result.reverted.length)}`);
      else if (result.skipped.length > 0) toast.warning('Nothing was reverted');
      else toast.info('Already as it was before the turn');
    } catch (e) {
      toast.error('Could not revert the turn', String(e));
    } finally {
      reverting = false;
      void client.invalidateQueries({ queryKey: queryKeys.coder.changes() });
    }
  }

  function statusVariant(status: string): 'secondary' | 'destructive' | 'outline' {
    if (status === 'deleted') return 'destructive';
    if (status === 'untracked' || status === 'added') return 'secondary';
    return 'outline';
  }
</script>

<div class="space-y-3">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <Select
      class="w-44"
      aria-label="Which changes to show"
      {options}
      value={source}
      onSelect={pick}
    />
    <div class="flex items-center gap-1">
      {#if checkpoint?.end && changes.length > 0}
        <Button
          size="sm"
          variant="outline"
          class="h-7 gap-1 text-xs"
          onclick={revert}
          disabled={reverting || turnOpen}
          title={turnOpen ? 'A turn is running' : 'Put the files back as they were before the turn'}
        >
          <RotateLeft class="h-3.5 w-3.5 {reverting ? 'animate-spin' : ''}" />
          Revert
        </Button>
      {/if}
      {#if onCommit && source === 'uncommitted' && changes.length > 0}
        <Button size="sm" variant="outline" class="h-7 gap-1 text-xs" onclick={onCommit}>
          <GitCommitHorizontal class="h-3.5 w-3.5" />
          Commit…
        </Button>
      {/if}
      <Button
        size="sm"
        variant="ghost"
        class="h-7 gap-1 text-xs"
        onclick={() => query.refetch()}
        disabled={loading || (ofTurn && !checkpoint)}
      >
        <RefreshCw class="h-3.5 w-3.5 {loading ? 'animate-spin' : ''}" />
        Refresh
      </Button>
    </div>
  </div>
  <p class="text-xs text-muted-foreground">
    {about} Select lines to leave a review comment; it goes with your next message.
  </p>

  {#if outcome && outcome.skipped.length > 0}
    <div class="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs" role="status">
      <p>Left alone when the turn was reverted:</p>
      <ul class="mt-1 space-y-0.5">
        {#each outcome.skipped as s (s.path)}
          <li class="break-words">
            <span class="font-mono">{s.path}</span>
            <span class="text-muted-foreground">({s.reason})</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if ofTurn && !checkpoint}
    <div class="text-xs text-muted-foreground">
      Portal has no checkpoint of this turn, so it cannot show the turn's own changes. It takes one
      only for a turn it runs itself, in the root folder of a git repository. If a checkpoint
      failed, the Logs page says why.
    </div>
  {:else if error}
    <div
      class="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      {error}
    </div>
  {:else if loading && changes.length === 0}
    <div class="text-xs text-muted-foreground">Loading git changes…</div>
  {:else if changes.length === 0}
    <div class="text-xs text-muted-foreground">
      {ofTurn ? 'No files changed while the turn ran.' : 'No git changes in workspace.'}
    </div>
  {:else}
    {#each changes as c (c.path)}
      <div class="rounded-md border border-border">
        <Button
          type="button"
          variant="ghost"
          class="divider-edge-b divider-edge-full h-auto w-full justify-start gap-2 rounded-none px-3 py-2 text-xs hover:bg-muted/40"
          onclick={() => toggle(c.path)}
        >
          <FileEdit class="h-4 w-4 shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate font-mono">{c.path}</span>
          <Badge variant={statusVariant(c.status)} class="text-xs">
            {c.status}
          </Badge>
          {#if c.additions > 0}
            <span class="font-mono text-xs text-diff-add-foreground">
              +{c.additions}
            </span>
          {/if}
          {#if c.deletions > 0}
            <span class="font-mono text-xs text-diff-del-foreground">
              -{c.deletions}
            </span>
          {/if}
        </Button>
        {#if expanded.has(c.path) && c.diff}
          <DiffView path={c.path} diff={c.diff} {workspaceRoot} />
        {/if}
      </div>
    {/each}
  {/if}
</div>
