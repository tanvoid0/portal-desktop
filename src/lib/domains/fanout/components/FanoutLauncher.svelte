<!-- Compare models: one prompt on 2 to 4 models, each in a git worktree of its own, all made from
     the same commit. Starting takes a few seconds (the worktrees, then the CLIs) and is all or
     nothing; on success the compare page opens. Providers and models come from the same backends
     list as the launcher's model picker, so a custom id or a hidden provider follows it. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import { goto } from '$app/navigation';
  import * as Dialog from '$lib/components/ui/dialog';
  import * as Alert from '$lib/components/ui/alert';
  import { Button } from '$lib/components/ui/button';
  import { Label } from '$lib/components/ui/label';
  import { Switch } from '$lib/components/ui/switch';
  import { Textarea } from '$lib/components/ui/textarea';
  import Select from '$lib/components/ui/select.svelte';
  import ProviderLogo from '$lib/components/ui/provider-logo.svelte';
  import CircleNotch from '~icons/fa6-solid/circle-notch';
  import Plus from '~icons/fa6-solid/plus';
  import TriangleAlert from '~icons/fa6-solid/triangle-exclamation';
  import XMark from '~icons/fa6-solid/xmark';
  import CoderProjectSelector from '$lib/domains/coder/components/CoderProjectSelector.svelte';
  import { DEFAULT_MODEL_LABEL } from '$lib/domains/coder/utils/modelChoices.js';
  import { agentBackendsQuery } from '$lib/domains/agents/queries/agentsQueries.js';
  import { getErrorMessage } from '$lib/utils/errorMessage';
  import { toast } from '$lib/utils/toast';
  import { createFanoutMutations, fanoutRepoQuery } from '../queries/fanoutQueries';
  import {
    DEFAULT_MODEL_VALUE,
    MAX_MEMBERS,
    MIN_MEMBERS,
    defaultRows,
    fanoutPath,
    fanoutProviders,
    modelOptions,
    repoProblem,
    toSpecs,
    uncommittedNotice,
    validateMembers,
    type MemberRow,
  } from '../utils/fanout';

  const FOLDER_STORAGE_KEY = 'portal-fanout-last-cwd';

  interface Props {
    open?: boolean;
    /** The folder the launcher holds now. */
    initialCwd?: string;
    /** What is typed in the launcher's composer. */
    initialPrompt?: string;
  }

  let { open = $bindable(false), initialCwd = '', initialPrompt = '' }: Props = $props();

  let cwd = $state('');
  let prompt = $state('');
  let acceptEdits = $state(true);
  /** null until the user edits a row: the rows are then the providers' defaults. */
  let picked = $state<MemberRow[] | null>(null);
  let startError = $state<string | null>(null);
  let nextRow = 3;

  const backendsQuery = createQuery(agentBackendsQuery);
  const backends = $derived(backendsQuery.data ?? []);
  const providers = $derived(fanoutProviders(backends));
  const providerOptions = $derived(providers.map((p) => ({ value: p.id, label: p.label })));
  const rows = $derived(picked ?? defaultRows(providers));
  const membersProblem = $derived(validateMembers(rows));

  const { start } = createFanoutMutations();
  const starting = $derived(start.isPending);

  // Each opening starts from what the launcher holds now.
  $effect(() => {
    if (!open) return;
    untrack(() => {
      cwd = initialCwd;
      prompt = initialPrompt;
      acceptEdits = true;
      picked = null;
      startError = null;
      start.reset();
    });
  });

  const folder = $derived(cwd.trim());
  const repoQuery = createQuery(() => ({
    ...fanoutRepoQuery(folder),
    enabled: open && folder !== '',
  }));
  const info = $derived(repoQuery.data ?? null);
  const problem = $derived(info ? repoProblem(info) : null);
  const notice = $derived(
    info && !problem ? uncommittedNotice(info.dirty_files, info.head, info.branch) : null
  );
  const repoError = $derived(
    repoQuery.error ? getErrorMessage(repoQuery.error, 'The folder could not be read.') : null
  );

  const ready = $derived(
    !starting &&
      folder !== '' &&
      prompt.trim() !== '' &&
      !!info &&
      !problem &&
      !membersProblem &&
      providers.length > 0
  );

  function setRows(next: MemberRow[]) {
    picked = next;
  }

  function setProvider(id: string, backendId: string) {
    setRows(rows.map((r) => (r.id === id ? { ...r, backendId, model: null } : r)));
  }

  function setModel(id: string, value: string) {
    const model = value === DEFAULT_MODEL_VALUE ? null : value;
    setRows(rows.map((r) => (r.id === id ? { ...r, model } : r)));
  }

  function removeRow(id: string) {
    setRows(rows.filter((r) => r.id !== id));
  }

  function addRow() {
    const backendId = rows.at(-1)?.backendId ?? providers[0]?.id ?? '';
    setRows([...rows, { id: `row-${nextRow++}`, backendId, model: null }]);
  }

  async function submit() {
    if (!ready) return;
    startError = null;
    let groupId: string;
    try {
      const group = await start.mutateAsync({
        repoRoot: folder,
        prompt: prompt.trim(),
        members: toSpecs(rows),
        acceptEdits,
      });
      groupId = group.id;
    } catch (e) {
      const message = getErrorMessage(e, 'The comparison could not be started.');
      startError = message;
      toast.error('Could not start the comparison', message);
      return;
    }
    open = false;
    await goto(fanoutPath(groupId));
  }

  // The dialog stays until the copies are made: closing it would hide a start that still runs.
  function onOpenChange(next: boolean) {
    if (!next && starting) return;
    open = next;
  }
</script>

<Dialog.Root {open} {onOpenChange}>
  <Dialog.Content
    showCloseButton={!starting}
    onEscapeKeydown={(e) => {
      if (starting) e.preventDefault();
    }}
    onInteractOutside={(e) => {
      if (starting) e.preventDefault();
    }}
    class="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-xl"
  >
    <Dialog.Header>
      <Dialog.Title>Compare models</Dialog.Title>
      <Dialog.Description>
        One prompt on 2 to 4 models. Each works in its own git worktree, made from the same commit,
        and you compare what they change side by side. Portal never merges for you.
      </Dialog.Description>
    </Dialog.Header>

    <form
      class="min-w-0"
      onsubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={starting} class="min-w-0 space-y-4 border-0 p-0">
        <div class="space-y-1.5">
          <Label>Folder</Label>
          <CoderProjectSelector bind:value={cwd} storageKey={FOLDER_STORAGE_KEY} />
          {#if folder && repoQuery.isPending}
            <p class="text-xs text-muted-foreground">Checking the folder…</p>
          {:else if repoError}
            <p class="text-xs text-destructive" role="alert">{repoError}</p>
          {/if}
        </div>

        {#if problem}
          <Alert.Root variant="destructive">
            <TriangleAlert />
            <Alert.Description>{problem}</Alert.Description>
          </Alert.Root>
        {:else if notice}
          <Alert.Root>
            <TriangleAlert class="text-amber-500" />
            <Alert.Description>{notice}</Alert.Description>
          </Alert.Root>
        {/if}

        <div class="space-y-1.5">
          <Label for="fanout-prompt">Prompt</Label>
          <Textarea
            id="fanout-prompt"
            bind:value={prompt}
            rows={4}
            placeholder="What should every model do?"
            class="max-h-60 resize-y"
          />
        </div>

        <div class="space-y-2">
          <Label>Models</Label>
          {#if backendsQuery.isPending}
            <p class="text-xs text-muted-foreground">Loading the installed agents…</p>
          {:else if backendsQuery.isError}
            <p class="text-xs text-destructive" role="alert">
              {getErrorMessage(backendsQuery.error, 'The installed agents could not be read.')}
            </p>
          {:else if providers.length === 0}
            <p class="text-xs text-destructive" role="alert">
              No agent CLI is installed. Install one, then check its status in
              <a href="/settings/ai/agents" class="underline">Settings &gt; AI &gt; Agent CLIs</a>.
            </p>
          {/if}

          {#each rows as row, i (row.id)}
            <div class="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <div class="flex min-w-0 items-center gap-2">
                <ProviderLogo id={row.backendId} class="size-4" />
                <Select
                  value={row.backendId}
                  options={providerOptions}
                  placeholder="Provider"
                  aria-label={`Provider of model ${i + 1}`}
                  onSelect={(v) => setProvider(row.id, v)}
                  class="min-w-0 flex-1"
                />
              </div>
              <Select
                value={row.model ?? DEFAULT_MODEL_VALUE}
                options={modelOptions(backends, row.backendId, DEFAULT_MODEL_LABEL)}
                aria-label={`Model ${i + 1}`}
                onSelect={(v) => setModel(row.id, v)}
                class="min-w-0"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove model ${i + 1}`}
                title="Remove this model"
                disabled={rows.length <= MIN_MEMBERS}
                onclick={() => removeRow(row.id)}
              >
                <XMark class="size-4" />
              </Button>
            </div>
          {/each}

          <div class="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={rows.length >= MAX_MEMBERS || providers.length === 0}
              onclick={addRow}
            >
              <Plus class="size-3.5" />
              Add model
            </Button>
            {#if membersProblem && providers.length > 0}
              <p class="text-xs text-muted-foreground">{membersProblem}</p>
            {/if}
          </div>
        </div>

        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0 space-y-0.5">
            <Label for="fanout-accept-edits">Let each model edit files without asking</Label>
            <p class="text-xs text-muted-foreground">
              Each runs in its provider's "accept edits" mode. Shell commands still ask.
            </p>
          </div>
          <Switch id="fanout-accept-edits" bind:checked={acceptEdits} class="mt-0.5" />
        </div>
      </fieldset>

      {#if startError}
        <Alert.Root variant="destructive" class="mt-4">
          <TriangleAlert />
          <Alert.Description class="break-words">{startError}</Alert.Description>
        </Alert.Root>
      {/if}

      <Dialog.Footer class="mt-4 items-center gap-2">
        {#if starting}
          <p class="mr-auto flex items-center gap-2 text-xs text-muted-foreground" role="status">
            <CircleNotch class="size-3.5 animate-spin" />
            Making copies… this takes a few seconds.
          </p>
        {/if}
        <Button type="button" variant="outline" disabled={starting} onclick={() => (open = false)}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          {starting ? 'Making copies…' : 'Start comparison'}
        </Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
